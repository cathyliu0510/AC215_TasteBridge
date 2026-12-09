"""TasteBridge MCP server: lets AI agents search the catalogue and get book picks for two readers.

Tools (all read-only; each wraps one route of the backend API, src/backend/SPEC.md section 4):

    search_books        GET  /books/search   find book IDs by title or author
    get_book            GET  /books/{id}     details and shelf tags for one book
    recommend_for_two   POST /recommend      five books for two readers, with a reason for each

Resource:

    tastebridge://model GET  /health         which model and data version the app is serving

Run it:

    tastebridge-mcp                                   # stdio, for Claude Desktop and other local hosts
    tastebridge-mcp --transport streamable-http       # HTTP on 127.0.0.1:8000/mcp

Configuration comes from the environment: TASTEBRIDGE_API_URL (default http://127.0.0.1:9000),
TASTEBRIDGE_API_TOKEN (optional bearer token) and MCP_ALLOWED_HOSTS (optional, comma-separated
Host header values to accept over HTTP, e.g. "mcp.example.org,mcp.example.org:443").
"""

from __future__ import annotations

import argparse
import json
import logging
import os
from collections.abc import Sequence
from typing import Annotated, Any, Literal

from mcp.server import MCPServer
from mcp.server.mcpserver.exceptions import ToolError
from mcp.server.transport_security import TransportSecuritySettings
from mcp.types import ToolAnnotations
from pydantic import BaseModel, Field
from starlette.requests import Request
from starlette.responses import JSONResponse, Response

from tastebridge_mcp.api import APIError, TasteBridgeAPI

DEFAULT_API_URL = "http://127.0.0.1:9000"

INSTRUCTIONS = """\
TasteBridge suggests books for two readers to read together, from a catalogue of 5,000 fantasy \
and mystery books (UCSD Goodreads data).

Typical flow:
1. For each book a reader names, call search_books and pick the matching book_id. If several \
books match, ask the user which one they mean.
2. Call recommend_for_two with 1-5 book IDs per reader (5 gives the best results).
3. Show each pick with both readers' reasons. Reasons are built from the catalogue data, so \
quote them rather than inventing your own.

Only recommend books that recommend_for_two returned. Books outside the catalogue cannot be used.\
"""

READ_ONLY = ToolAnnotations(read_only_hint=True, idempotent_hint=True, open_world_hint=False)

BookIds = Annotated[
    list[Annotated[str, Field(min_length=1, max_length=64)]],
    Field(min_length=1, max_length=5, description="1-5 book_id values from search_books, no duplicates."),
]


class BookSummary(BaseModel):
    book_id: str
    title: str
    author: str
    year: int | None = None


class BookDetails(BookSummary):
    shelves: list[str] = Field(description="Goodreads shelf tags, most common first.")


class Pick(BaseModel):
    rank: int
    book_id: str
    title: str
    author: str
    year: int | None = None
    score: float = Field(description="Combined fit used for ranking (higher is better).")
    fit_reader_a: float = Field(description="How well the book fits reader A's picks (cosine, -1 to 1).")
    fit_reader_b: float = Field(description="How well the book fits reader B's picks (cosine, -1 to 1).")
    reason_reader_a: str
    reason_reader_b: str


class Recommendations(BaseModel):
    mode: str
    model_version: str
    reader_a_top_shelves: list[str]
    reader_b_top_shelves: list[str]
    picks: list[Pick]


def build_server(api: TasteBridgeAPI) -> MCPServer:
    """Create the MCP server around one API client (tests pass a client with a fake transport)."""
    mcp = MCPServer(
        name="tastebridge",
        title="TasteBridge",
        description="Find books two readers will both enjoy.",
        instructions=INSTRUCTIONS,
        version="0.1.0",
    )

    @mcp.tool(title="Search the TasteBridge catalogue", annotations=READ_ONLY)
    async def search_books(
        query: Annotated[
            str,
            Field(min_length=1, max_length=100, description="Words from a title or an author's name."),
        ],
        limit: Annotated[int, Field(ge=1, le=25, description="Most results to return.")] = 5,
    ) -> list[BookSummary]:
        """Find books in TasteBridge's 5,000-book fantasy and mystery catalogue by title or author.

        Returns book_id values to pass to recommend_for_two. Titles starting with the query come
        first. An empty list means the book is not in the catalogue.
        """
        rows = await _call(api.search_books(query, limit))
        return [BookSummary.model_validate(row) for row in rows]

    @mcp.tool(title="Get one book's details", annotations=READ_ONLY)
    async def get_book(
        book_id: Annotated[str, Field(min_length=1, max_length=64, description="A book_id from search_books.")],
    ) -> BookDetails:
        """Get the title, author, year and Goodreads shelf tags for one TasteBridge book."""
        return BookDetails.model_validate(await _call(api.get_book(book_id)))

    @mcp.tool(title="Recommend books for two readers", annotations=READ_ONLY)
    async def recommend_for_two(
        reader_a: BookIds,
        reader_b: BookIds,
        mode: Annotated[
            Literal["least_misery", "average"],
            Field(
                description=(
                    "least_misery (default) ranks each book by the reader it suits less, so both "
                    "readers must like it; average ranks by the mean fit."
                )
            ),
        ] = "least_misery",
        k: Annotated[int, Field(ge=1, le=20, description="How many books to return.")] = 5,
    ) -> Recommendations:
        """Suggest books two readers would both enjoy, each with a separate reason for each reader.

        Each reader gives 1-5 favourite books as book_id values from search_books. Their own
        favourites are never recommended back. Quote the reasons as given: they come from the
        catalogue (closest favourite, same author, shared shelves), not from a language model.
        """
        body = await _call(api.recommend(list(reader_a), list(reader_b), k, mode))
        return _recommendations(body)

    @mcp.resource(
        "tastebridge://model",
        name="model",
        title="Model being served",
        description="Which TasteBridge model and data version the app is serving, and the catalogue size.",
        mime_type="application/json",
    )
    async def model() -> str:
        return json.dumps(await _call(api.health()))

    @mcp.custom_route("/healthz", methods=["GET"])
    async def healthz(request: Request) -> Response:
        """Liveness probe for containers. It does not call the TasteBridge API."""
        return JSONResponse({"status": "ok"})

    return mcp


async def _call(awaitable: Any) -> Any:
    """Await an API call; turn API failures into tool errors the agent can read."""
    try:
        return await awaitable
    except APIError as exc:
        raise ToolError(str(exc)) from exc


def _recommendations(body: dict[str, Any]) -> Recommendations:
    """Keep what an agent needs from /recommend; drop map coordinates and cover URLs."""
    picks = []
    for rec in body.get("recommendations", []):
        book, reasons = rec["book"], rec["reasons"]
        picks.append(
            Pick(
                rank=rec["rank"],
                book_id=book["book_id"],
                title=book["title"],
                author=book["author"],
                year=book.get("year"),
                score=rec["score"],
                fit_reader_a=rec["fit_a"],
                fit_reader_b=rec["fit_b"],
                reason_reader_a=reasons["reader_a"]["text"],
                reason_reader_b=reasons["reader_b"]["text"],
            )
        )
    shelves = body.get("top_shelves") or {}
    return Recommendations(
        mode=body.get("aggregation", ""),
        model_version=body.get("model_version", ""),
        reader_a_top_shelves=shelves.get("reader_a", []),
        reader_b_top_shelves=shelves.get("reader_b", []),
        picks=picks,
    )


def _transport_security(allowed_hosts: str | None) -> TransportSecuritySettings | None:
    """Turn on DNS-rebinding protection for the listed hosts. None keeps the SDK default."""
    hosts = [h.strip() for h in (allowed_hosts or "").split(",") if h.strip()]
    if not hosts:
        return None
    origins = [f"{scheme}://{h}" for h in hosts for scheme in ("http", "https")]
    return TransportSecuritySettings(
        enable_dns_rebinding_protection=True, allowed_hosts=hosts, allowed_origins=origins
    )


def parse_args(argv: Sequence[str] | None = None) -> argparse.Namespace:
    ap = argparse.ArgumentParser(prog="tastebridge-mcp", description=__doc__.splitlines()[0])
    ap.add_argument("--transport", choices=["stdio", "streamable-http"], default="stdio")
    ap.add_argument("--host", default="127.0.0.1", help="HTTP only. Use 0.0.0.0 in a container.")
    ap.add_argument("--port", type=int, default=8000, help="HTTP only.")
    ap.add_argument(
        "--api-url",
        default=os.environ.get("TASTEBRIDGE_API_URL", DEFAULT_API_URL),
        help="TasteBridge API root (env TASTEBRIDGE_API_URL). Through the frontend relay, end it in /api.",
    )
    return ap.parse_args(argv)


def main(argv: Sequence[str] | None = None) -> None:
    args = parse_args(argv)
    logging.getLogger("httpx").setLevel(logging.WARNING)  # one INFO line per API call is noise
    api = TasteBridgeAPI(args.api_url, token=os.environ.get("TASTEBRIDGE_API_TOKEN") or None)
    server = build_server(api)
    if args.transport == "stdio":
        server.run("stdio")
    else:
        server.run(
            "streamable-http",
            host=args.host,
            port=args.port,
            stateless_http=True,
            json_response=True,
            transport_security=_transport_security(os.environ.get("MCP_ALLOWED_HOSTS")),
        )


if __name__ == "__main__":  # pragma: no cover
    main()
