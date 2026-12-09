"""A fake TasteBridge API (httpx.MockTransport) that follows src/backend/SPEC.md section 4."""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from typing import Any
from urllib.parse import unquote

import httpx
import pytest

from tastebridge_mcp.api import TasteBridgeAPI
from tastebridge_mcp.server import build_server

BOOKS = {
    "w_1001": {"book_id": "w_1001", "title": "Mistborn: The Final Empire", "author": "Brandon Sanderson",
               "year": 2006, "shelves": ["epic-fantasy", "heist", "magic-system"], "cover_url": None},
    "w_2001": {"book_id": "w_2001", "title": "Gone Girl", "author": "Gillian Flynn",
               "year": 2012, "shelves": ["thriller", "unreliable-narrator"], "cover_url": None},
    "w_3001": {"book_id": "w_3001", "title": "The Lies of Locke Lamora", "author": "Scott Lynch",
               "year": 2006, "shelves": ["heist", "found-family", "fantasy"], "cover_url": None},
    "a/b?1": {"book_id": "a/b?1", "title": "Odd ID", "author": "Test Author",
              "year": None, "shelves": [], "cover_url": None},
}

HEALTH = {
    "status": "ok",
    "model_version": "b2-als-gr-317756d1a1ad",
    "artifact_fingerprint": "cb4457b668e3561692d557a44a54378966fc400719120162c2838a76258e0164",
    "data_version": "gr-317756d1a1ad",
    "num_books": 5000,
}


def summary(book: dict[str, Any]) -> dict[str, Any]:
    return {k: book[k] for k in ("book_id", "title", "author", "year", "cover_url")}


def recommend_body(aggregation: str) -> dict[str, Any]:
    pick = BOOKS["w_3001"]
    return {
        "model_version": HEALTH["model_version"],
        "artifact_fingerprint": HEALTH["artifact_fingerprint"],
        "aggregation": aggregation,
        "top_shelves": {"reader_a": ["epic-fantasy", "heist"], "reader_b": ["thriller"]},
        "recommendations": [
            {
                "rank": 1,
                "book": pick,
                "score": 0.71,
                "fit_a": 0.83,
                "fit_b": 0.71,
                "reasons": {
                    "reader_a": {"seed_id": "w_1001", "seed_title": "Mistborn: The Final Empire",
                                 "same_author": False, "shared_shelves": ["heist"],
                                 "text": "Closest to your pick Mistborn: The Final Empire; shared shelves: heist."},
                    "reader_b": {"seed_id": "w_2001", "seed_title": "Gone Girl", "same_author": False,
                                 "shared_shelves": [], "text": "Closest to your pick Gone Girl."},
                },
                "position": {"x": 0.12, "y": -0.4},
            }
        ],
        "galaxy": {"reader_a": [], "reader_b": [], "bridges": []},
    }


@dataclass
class FakeAPI:
    """Records every request and answers like the real backend."""

    requests: list[httpx.Request] = field(default_factory=list)

    def handler(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        path = request.url.path
        if request.method == "GET" and path == "/health":
            return httpx.Response(200, json=HEALTH)
        if request.method == "GET" and path == "/books/search":
            q = request.url.params["q"].lower()
            limit = int(request.url.params["limit"])
            hits = [summary(b) for b in BOOKS.values() if q in b["title"].lower() or q in b["author"].lower()]
            return httpx.Response(200, json=hits[:limit])
        if request.method == "GET" and path.startswith("/books/"):
            raw = request.url.raw_path.decode().split("?", 1)[0]
            book_id = unquote(raw.removeprefix("/books/"))
            if book_id in BOOKS:
                return httpx.Response(200, json=BOOKS[book_id])
            return httpx.Response(404, json={"detail": "Book not found"})
        if request.method == "POST" and path == "/recommend":
            body = json.loads(request.content)
            unknown = [b for b in body["reader_a"] + body["reader_b"] if b not in BOOKS]
            if unknown:
                return httpx.Response(
                    404, json={"detail": {"message": "Unknown book IDs", "unknown_ids": unknown}}
                )
            return httpx.Response(200, json=recommend_body(body["aggregation"]))
        return httpx.Response(404, json={"detail": "Not Found"})

    @property
    def calls(self) -> list[str]:
        return [f"{r.method} {r.url.path}" for r in self.requests]


@pytest.fixture
def anyio_backend() -> str:
    return "asyncio"


@pytest.fixture
def fake() -> FakeAPI:
    return FakeAPI()


@pytest.fixture
def api(fake: FakeAPI) -> TasteBridgeAPI:
    return TasteBridgeAPI("http://tastebridge.test", transport=httpx.MockTransport(fake.handler))


@pytest.fixture
def server(api: TasteBridgeAPI):
    return build_server(api)
