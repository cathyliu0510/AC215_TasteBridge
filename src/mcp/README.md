# TasteBridge MCP server

Lets AI agents (Claude, ChatGPT, Cursor and any other [Model Context Protocol](https://modelcontextprotocol.io)
client) use TasteBridge: search the catalogue and get books for two readers, each with a reason for each reader.

The server is a thin layer over the public API (`src/backend/SPEC.md`, section 4). It holds no model files.
It works with whichever model the backend serves, so swapping B2 ALS for the two-tower model needs no change here.

## What agents can use

| MCP name | Kind | Calls | What it does |
|---|---|---|---|
| `search_books(query, limit=5)` | tool | `GET /books/search` | Find `book_id`s by title or author |
| `get_book(book_id)` | tool | `GET /books/{id}` | Title, author, year, shelf tags |
| `recommend_for_two(reader_a, reader_b, mode="least_misery", k=5)` | tool | `POST /recommend` | 1-5 book IDs per reader → ranked picks with both fits and both reasons |
| `tastebridge://model` | resource | `GET /health` | Model version, fingerprint, data version, catalogue size |

**Design choices**

- **Read-only.** Every tool is marked read-only and idempotent. Voting (`POST /feedback`) is left out on purpose for now.
- **Grounded.** Agents get book IDs and the backend's rule-built reasons. The server instructions tell agents to quote those reasons and recommend only books the tool returned.
- **Checked before the API is called.** The input schemas carry the API's rules (1-5 books per reader, `mode` ∈ {least_misery, average}, `k` 1-20), so bad calls fail fast.
- **Errors an agent can act on.** Example: "These book IDs are not in the TasteBridge catalogue: w_404. Use search_books to find valid IDs."
- **Slim output.** Map coordinates and cover URLs are dropped. Each pick has rank, book, score, `fit_reader_a`, `fit_reader_b` and the two reasons.

## Run it

Set `TASTEBRIDGE_API_URL` to the API root, which is one of:

- the backend itself: `http://127.0.0.1:9000`, the default;
- the app through its frontend relay: `http://<app host>/api`;
- the backend Service inside the cluster: `http://backend:9000`.

```bash
cd src/mcp
uv sync
TASTEBRIDGE_API_URL=http://127.0.0.1:9000 uv run tastebridge-mcp
TASTEBRIDGE_API_URL=http://127.0.0.1:9000 uv run tastebridge-mcp --transport streamable-http --port 8000
```

The first command serves over stdio, for desktop hosts. The second serves over HTTP: the MCP endpoint is `http://127.0.0.1:8000/mcp`, and `/healthz` answers liveness probes.

| Environment variable | Default | Meaning |
|---|---|---|
| `TASTEBRIDGE_API_URL` | `http://127.0.0.1:9000` | API root (also `--api-url`) |
| `TASTEBRIDGE_API_TOKEN` | unset | Bearer token sent to the API, e.g. a Cloud Run identity token |
| `MCP_ALLOWED_HOSTS` | unset | HTTP only. Comma-separated Host headers to accept. Setting it turns on DNS-rebinding protection. On `127.0.0.1` the SDK turns that protection on by itself. |

**Claude Desktop.** Add this to `claude_desktop_config.json` (Settings → Developer → Edit Config), then restart the app:

```json
{
  "mcpServers": {
    "tastebridge": {
      "command": "uv",
      "args": ["run", "--directory", "/absolute/path/to/AC215_TasteBridge/src/mcp", "tastebridge-mcp"],
      "env": { "TASTEBRIDGE_API_URL": "http://<app host>/api" }
    }
  }
}
```

Then ask, for example: *"I loved Mistborn and my friend loved Gone Girl. Use TasteBridge to find a book we'd both enjoy."*

**MCP Inspector** (manual testing in a browser):

```bash
npx @modelcontextprotocol/inspector uv run --directory src/mcp tastebridge-mcp
```

**Docker** (streamable HTTP on port 8000):

```bash
docker build -t tastebridge-mcp src/mcp
docker run --rm -p 8000:8000 -e TASTEBRIDGE_API_URL=http://host.docker.internal:9000 tastebridge-mcp
```

## Tests

```bash
cd src/mcp
uv tool run --from ruff==0.14.5 ruff check tastebridge_mcp tests
uv run pytest --cov
```

There are 34 tests, at 100% line coverage. They run in under a second, with no network and no model files.

- `test_api.py` checks the HTTP requests sent: query and limit, the URL-encoded ID, the exact `/recommend` body, and that the token header is sent only when set. It also checks that every failure becomes a clear message: 404 with unknown IDs, 422, 401/403, 5xx, timeouts, an unreachable API, and a response that isn't JSON.
- `test_server.py` drives the server with a real in-memory MCP client against a fake API that follows SPEC section 4. It covers:
  - the tool list and their read-only annotations;
  - the input schemas;
  - the structured outputs;
  - rejecting bad arguments before any API call;
  - the model resource;
  - `/healthz`;
  - the command-line wiring.

[MCP CI](../../.github/workflows/mcp.yml) runs the same lint and tests on every push that touches `src/mcp`, with a 70% coverage gate.
It uses the same action pins, uv and ruff versions as App CI.

The server was also checked end to end against the real backend running its 52-book sample model:

- over streamable HTTP, `search_books` → `recommend_for_two` returned three picks with both readers' reasons;
- an unknown ID returned the tool error above;
- the model resource reported the served model;
- over stdio, `get_book` returned the book's details.

## Not done yet

- **No authentication on the MCP endpoint itself.** The deployed endpoint is public; its tools are read-only and call only routes the public app already exposes. Put it behind a token before adding any tool that writes.
- **Plain HTTP.** The deployed endpoint has no TLS, so hosts that only accept HTTPS connectors need the local setup above.
- **No voting tool.** If one is added, it must send the `model_version` from the `/recommend` response and handle 409, which means the model changed.

## Deployed on Kubernetes

[`deploy/kubernetes/manifests/mcp.yaml`](../../deploy/kubernetes/manifests/mcp.yaml) runs this server on the GKE cluster next to the app, on its own load balancer, calling the backend Service at `http://backend:9000`. `deploy/kubernetes/deploy.sh` builds this image, rolls it out and checks that `search_books` and `recommend_for_two` work through the public endpoint; `deploy.sh status` prints the endpoint. Connect from Claude Code with:

```bash
claude mcp add --transport http tastebridge http://35.255.219.86/mcp
```
