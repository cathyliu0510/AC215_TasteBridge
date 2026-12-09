"""TasteBridgeAPI: the right requests go out, and every failure becomes a message an agent can act on."""

from __future__ import annotations

import json

import httpx
import pytest

from tastebridge_mcp.api import APIError, TasteBridgeAPI

pytestmark = pytest.mark.anyio


def api_answering(response: httpx.Response | Exception, seen: list | None = None) -> TasteBridgeAPI:
    def handler(request: httpx.Request) -> httpx.Response:
        if seen is not None:
            seen.append(request)
        if isinstance(response, Exception):
            raise response
        return response

    return TasteBridgeAPI("http://tastebridge.test/api/", transport=httpx.MockTransport(handler))


async def test_search_sends_query_and_limit(api, fake) -> None:
    rows = await api.search_books("mistborn", 3)
    assert [r["book_id"] for r in rows] == ["w_1001"]
    request = fake.requests[0]
    assert request.url.path == "/books/search"
    assert request.url.params["q"] == "mistborn" and request.url.params["limit"] == "3"


async def test_get_book_url_encodes_the_whole_id(api, fake) -> None:
    book = await api.get_book("a/b?1")
    assert book["title"] == "Odd ID"
    assert fake.requests[0].url.raw_path == b"/books/a%2Fb%3F1"


async def test_recommend_posts_the_spec_body(api, fake) -> None:
    await api.recommend(["w_1001"], ["w_2001"], 5, "average")
    sent = json.loads(fake.requests[0].content)
    assert sent == {"reader_a": ["w_1001"], "reader_b": ["w_2001"], "k": 5, "aggregation": "average"}


async def test_base_url_keeps_the_relay_prefix_and_drops_a_trailing_slash() -> None:
    seen: list[httpx.Request] = []
    api = api_answering(httpx.Response(200, json={"status": "ok"}), seen)
    assert api.base_url == "http://tastebridge.test/api"
    await api.health()
    assert seen[0].url.path == "/api/health"


async def test_token_is_sent_only_when_configured() -> None:
    seen: list[httpx.Request] = []
    handler = httpx.MockTransport(lambda r: seen.append(r) or httpx.Response(200, json={}))
    await TasteBridgeAPI("http://t", token="secret", transport=handler).health()
    await TasteBridgeAPI("http://t", transport=handler).health()
    assert seen[0].headers["Authorization"] == "Bearer secret"
    assert "Authorization" not in seen[1].headers


@pytest.mark.parametrize(
    ("response", "expected"),
    [
        (httpx.Response(404, json={"detail": {"message": "x", "unknown_ids": ["w_9", "w_8"]}}),
         "These book IDs are not in the TasteBridge catalogue: w_9, w_8. Use search_books"),
        (httpx.Response(404, json={"detail": "Book not found"}), "That book is not in the TasteBridge catalogue"),
        (httpx.Response(422, json={"detail": [{"loc": ["body", "reader_a"], "msg": "too many books"}]}),
         "rejected the request: reader_a: too many books."),
        (httpx.Response(422, json={"detail": {"message": "duplicate IDs"}}), "rejected the request: duplicate IDs"),
        (httpx.Response(422, text="plain text"), "rejected the request: plain text"),
        (httpx.Response(401, json={}), "refused access"),
        (httpx.Response(403, json={}), "refused access"),
        (httpx.Response(503, json={}), "internal error (HTTP 503)"),
        (httpx.Response(409, json={"detail": []}), "HTTP 409: no details given."),
        (httpx.Response(200, text="<html>"), "not JSON"),
    ],
)
async def test_errors_become_actionable_messages(response: httpx.Response, expected: str) -> None:
    with pytest.raises(APIError, match=None) as err:
        await api_answering(response).health()
    assert expected in str(err.value)


@pytest.mark.parametrize(
    ("exc", "expected"),
    [
        (httpx.ReadTimeout("slow"), "did not answer in time"),
        (httpx.ConnectError("refused"), "Could not reach the TasteBridge API at http://tastebridge.test/api"),
    ],
)
async def test_network_failures_become_actionable_messages(exc: Exception, expected: str) -> None:
    with pytest.raises(APIError) as err:
        await api_answering(exc).health()
    assert expected in str(err.value)
