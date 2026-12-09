"""The MCP server, driven by a real in-memory MCP client against the fake API."""

from __future__ import annotations

import json

import httpx
import pytest
from mcp import Client

from tastebridge_mcp import server as server_module
from tastebridge_mcp.server import DEFAULT_API_URL, _transport_security, parse_args

pytestmark = pytest.mark.anyio


async def test_lists_three_read_only_tools_and_the_model_resource(server) -> None:
    async with Client(server) as client:
        tools = {t.name: t for t in (await client.list_tools()).tools}
        resources = [str(r.uri) for r in (await client.list_resources()).resources]
    assert set(tools) == {"search_books", "get_book", "recommend_for_two"}
    for tool in tools.values():
        assert tool.annotations.read_only_hint is True
        assert tool.description and tool.output_schema
    assert resources == ["tastebridge://model"]


async def test_recommend_schema_limits_each_reader_to_five_books(server) -> None:
    async with Client(server) as client:
        tools = {t.name: t for t in (await client.list_tools()).tools}
    props = tools["recommend_for_two"].input_schema["properties"]
    assert props["reader_a"]["minItems"] == 1 and props["reader_a"]["maxItems"] == 5
    assert props["mode"]["enum"] == ["least_misery", "average"]
    assert props["mode"]["default"] == "least_misery"


async def test_search_books_returns_ids_to_use(server, fake) -> None:
    async with Client(server) as client:
        result = await client.call_tool("search_books", {"query": "gone"})
    assert result.is_error is False
    rows = result.structured_content["result"]
    assert rows == [{"book_id": "w_2001", "title": "Gone Girl", "author": "Gillian Flynn", "year": 2012}]
    assert fake.requests[0].url.params["limit"] == "5"


async def test_get_book_returns_shelves(server) -> None:
    async with Client(server) as client:
        result = await client.call_tool("get_book", {"book_id": "w_1001"})
    assert result.structured_content["shelves"] == ["epic-fantasy", "heist", "magic-system"]


async def test_recommend_for_two_defaults_to_least_misery_and_keeps_both_reasons(server, fake) -> None:
    async with Client(server) as client:
        result = await client.call_tool("recommend_for_two", {"reader_a": ["w_1001"], "reader_b": ["w_2001"]})
    assert result.is_error is False
    assert json.loads(fake.requests[0].content) == {
        "reader_a": ["w_1001"], "reader_b": ["w_2001"], "k": 5, "aggregation": "least_misery"
    }
    out = result.structured_content
    assert out["mode"] == "least_misery" and out["model_version"] == "b2-als-gr-317756d1a1ad"
    assert out["reader_a_top_shelves"] == ["epic-fantasy", "heist"]
    pick = out["picks"][0]
    assert pick["book_id"] == "w_3001" and pick["fit_reader_a"] == 0.83 and pick["fit_reader_b"] == 0.71
    assert pick["reason_reader_a"].startswith("Closest to your pick Mistborn")
    assert pick["reason_reader_b"] == "Closest to your pick Gone Girl."
    assert "galaxy" not in out and "position" not in pick


async def test_recommend_for_two_passes_mode_and_k(server, fake) -> None:
    async with Client(server) as client:
        await client.call_tool(
            "recommend_for_two", {"reader_a": ["w_1001"], "reader_b": ["w_2001"], "mode": "average", "k": 3}
        )
    sent = json.loads(fake.requests[0].content)
    assert sent["aggregation"] == "average" and sent["k"] == 3


@pytest.mark.parametrize(
    "arguments",
    [
        {"reader_a": ["w_1", "w_2", "w_3", "w_4", "w_5", "w_6"], "reader_b": ["w_2001"]},
        {"reader_a": [], "reader_b": ["w_2001"]},
        {"reader_a": ["w_1001"], "reader_b": ["w_2001"], "mode": "best"},
        {"reader_a": ["w_1001"], "reader_b": ["w_2001"], "k": 0},
    ],
)
async def test_bad_arguments_are_rejected_before_calling_the_api(server, fake, arguments) -> None:
    async with Client(server) as client:
        result = await client.call_tool("recommend_for_two", arguments)
    assert result.is_error is True
    assert fake.requests == []


async def test_unknown_ids_come_back_as_a_tool_error_naming_them(server) -> None:
    async with Client(server) as client:
        result = await client.call_tool("recommend_for_two", {"reader_a": ["w_404"], "reader_b": ["w_2001"]})
    assert result.is_error is True
    text = result.content[0].text
    assert "w_404" in text and "search_books" in text


async def test_model_resource_reports_the_served_model(server) -> None:
    async with Client(server) as client:
        result = await client.read_resource("tastebridge://model")
    health = json.loads(result.contents[0].text)
    assert health["model_version"] == "b2-als-gr-317756d1a1ad" and health["num_books"] == 5000


async def test_healthz_answers_without_calling_the_api(server, fake) -> None:
    app = server.streamable_http_app(stateless_http=True, json_response=True, host="0.0.0.0")
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://mcp") as http:
        response = await http.get("/healthz")
    assert response.status_code == 200 and response.json() == {"status": "ok"}
    assert fake.requests == []


def test_transport_security_is_off_unless_hosts_are_listed() -> None:
    assert _transport_security(None) is None
    assert _transport_security(" , ") is None
    settings = _transport_security("mcp.example.org, mcp.example.org:443")
    assert settings.enable_dns_rebinding_protection is True
    assert settings.allowed_hosts == ["mcp.example.org", "mcp.example.org:443"]
    assert "https://mcp.example.org" in settings.allowed_origins


def test_api_url_comes_from_the_environment(monkeypatch) -> None:
    monkeypatch.delenv("TASTEBRIDGE_API_URL", raising=False)
    assert parse_args([]).api_url == DEFAULT_API_URL
    monkeypatch.setenv("TASTEBRIDGE_API_URL", "https://app.example.org/api")
    args = parse_args(["--transport", "streamable-http", "--port", "9100"])
    assert (args.api_url, args.transport, args.port) == ("https://app.example.org/api", "streamable-http", 9100)


@pytest.mark.parametrize("transport", ["stdio", "streamable-http"])
def test_main_wires_settings_into_the_server(monkeypatch, transport) -> None:
    runs: list[tuple] = []
    monkeypatch.setattr(server_module.MCPServer, "run", lambda self, t, **kw: runs.append((t, kw)))
    monkeypatch.setenv("TASTEBRIDGE_API_TOKEN", "tok")
    monkeypatch.setenv("MCP_ALLOWED_HOSTS", "mcp.example.org")
    server_module.main(["--transport", transport, "--host", "0.0.0.0"])
    name, kwargs = runs[0]
    assert name == transport
    if transport == "streamable-http":
        assert kwargs["host"] == "0.0.0.0" and kwargs["stateless_http"] is True
        assert kwargs["transport_security"].allowed_hosts == ["mcp.example.org"]
    else:
        assert kwargs == {}
