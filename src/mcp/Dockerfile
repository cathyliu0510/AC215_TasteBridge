# TasteBridge MCP server (streamable HTTP). Same base and uv pin as the backend image.
FROM python:3.12-slim-bookworm

COPY --from=ghcr.io/astral-sh/uv:0.12.19 /uv /uvx /bin/

ENV PYTHONUNBUFFERED=1 \
    UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    UV_NO_CACHE=1 \
    PATH="/app/.venv/bin:$PATH" \
    PORT=8000 \
    TASTEBRIDGE_API_URL=http://backend:9000

RUN useradd --create-home --uid 1000 app
WORKDIR /app

# Dependencies first, so code edits reuse this layer
COPY pyproject.toml uv.lock .python-version README.md ./
RUN uv sync --frozen --no-dev --no-install-project

COPY tastebridge_mcp ./tastebridge_mcp
RUN uv sync --frozen --no-dev

USER app
EXPOSE 8000

# MCP endpoint: http://<host>:$PORT/mcp   Liveness probe: GET /healthz
CMD ["sh", "-c", "exec tastebridge-mcp --transport streamable-http --host 0.0.0.0 --port ${PORT}"]
