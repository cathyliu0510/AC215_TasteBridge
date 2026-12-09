"""A small async client for the TasteBridge HTTP API (src/backend/SPEC.md, section 4).

The MCP server only talks to the public API, so it works with whichever model the backend serves
and needs no change when the model is swapped. Every failure becomes an `APIError` whose message is
written for the agent that called the tool: what went wrong and what to do next.
"""

from __future__ import annotations

from typing import Any
from urllib.parse import quote

import httpx

DEFAULT_TIMEOUT = httpx.Timeout(10.0, connect=5.0)


class APIError(Exception):
    """A TasteBridge API call failed. The message is safe to show to an agent."""


class TasteBridgeAPI:
    """Calls the five read-only routes the MCP tools need.

    `base_url` is the API root: `http://127.0.0.1:9000` for the backend directly, or
    `https://<app host>/api` through the frontend relay. An optional bearer `token` is sent on
    every request (for example a Cloud Run identity token).
    """

    def __init__(
        self,
        base_url: str,
        token: str | None = None,
        transport: httpx.AsyncBaseTransport | None = None,
        timeout: httpx.Timeout = DEFAULT_TIMEOUT,
    ) -> None:
        headers = {"Accept": "application/json", "User-Agent": "tastebridge-mcp/0.1"}
        if token:
            headers["Authorization"] = f"Bearer {token}"
        self.base_url = base_url.rstrip("/")
        self._headers = headers
        self._timeout = timeout
        self._transport = transport

    async def health(self) -> dict[str, Any]:
        return await self._request("GET", "/health")

    async def search_books(self, query: str, limit: int) -> list[dict[str, Any]]:
        return await self._request("GET", "/books/search", params={"q": query, "limit": limit})

    async def get_book(self, book_id: str) -> dict[str, Any]:
        # SPEC 4.3: URL-encode the whole ID, so IDs with slashes or "?" stay one path segment.
        return await self._request("GET", f"/books/{quote(book_id, safe='')}")

    async def recommend(
        self, reader_a: list[str], reader_b: list[str], k: int, aggregation: str
    ) -> dict[str, Any]:
        body = {"reader_a": reader_a, "reader_b": reader_b, "k": k, "aggregation": aggregation}
        return await self._request("POST", "/recommend", json=body)

    async def _request(self, method: str, path: str, **kwargs: Any) -> Any:
        # One short-lived client per call: tool calls are rare and small, and this keeps the server
        # free of connection state across MCP sessions and transports.
        try:
            async with httpx.AsyncClient(
                base_url=self.base_url,
                headers=self._headers,
                timeout=self._timeout,
                transport=self._transport,
            ) as client:
                response = await client.request(method, path, **kwargs)
        except httpx.TimeoutException as exc:
            raise APIError("The TasteBridge API did not answer in time. Try again shortly.") from exc
        except httpx.HTTPError as exc:
            raise APIError(f"Could not reach the TasteBridge API at {self.base_url}.") from exc

        if response.is_success:
            try:
                return response.json()
            except ValueError as exc:
                raise APIError("The TasteBridge API returned a response that is not JSON.") from exc
        raise APIError(_error_message(response))


def _error_message(response: httpx.Response) -> str:
    """Turn an error response into one sentence an agent can act on."""
    status = response.status_code
    detail = _detail(response)
    if status == 404:
        unknown = detail.get("unknown_ids") if isinstance(detail, dict) else None
        if unknown:
            ids = ", ".join(str(i) for i in unknown)
            return (
                f"These book IDs are not in the TasteBridge catalogue: {ids}. "
                "Use search_books to find valid IDs."
            )
        return "That book is not in the TasteBridge catalogue. Use search_books to find valid IDs."
    if status == 422:
        return f"The TasteBridge API rejected the request: {_summarise(detail)}"
    if status in (401, 403):
        return "The TasteBridge API refused access. Check the token this MCP server is configured with."
    if status >= 500:
        return f"The TasteBridge API had an internal error (HTTP {status}). Try again shortly."
    return f"The TasteBridge API returned HTTP {status}: {_summarise(detail)}"


def _detail(response: httpx.Response) -> Any:
    try:
        body = response.json()
    except ValueError:
        return response.text[:200]
    return body.get("detail", body) if isinstance(body, dict) else body


def _summarise(detail: Any) -> str:
    """FastAPI 422 details are a list of {loc, msg}; keep only the parts an agent needs."""
    if isinstance(detail, list):
        parts = []
        for item in detail[:3]:
            if isinstance(item, dict):
                loc = ".".join(str(p) for p in item.get("loc", []) if p != "body")
                msg = item.get("msg", "invalid value")
                parts.append(f"{loc}: {msg}" if loc else str(msg))
        if parts:
            return "; ".join(parts) + "."
    if isinstance(detail, dict) and "message" in detail:
        return str(detail["message"])
    return str(detail) if detail else "no details given."
