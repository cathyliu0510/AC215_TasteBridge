"""Reader service: turn a reader's favourite books into M1 two-tower interest vectors.

The backend keeps scoring and ranking (it already holds the item vectors, `item_embeddings.npy`).
This service runs only the part that needs PyTorch, the reader tower, using the exact code the
team evaluator scored (`TwoTower.load` and `TwoTower.reader_vector`), so served scores match
offline scores by construction:

    score(book i) = tau * logsumexp_j (u_j . z_i / tau)      u = interests, z = item vectors

    POST /taste   {"favorites": ["<book_id>", ...]}  (1-5 distinct IDs)
               -> {"model_version": ..., "tau": 0.1, "interests": [[...], ...]}
    GET  /health  -> {"status": "ok", "model_version": ..., "num_books": ...}

    python -m twotower.serve --model-dir MODEL_DIR [--host 0.0.0.0] [--port 9100]

MODEL_DIR is a published model folder (two_tower.pt, items.json, params.json and meta.json).
Python's standard HTTP server keeps the image free of a web framework; requests are tiny.
"""

from __future__ import annotations

import argparse
import json
import logging
import os
from collections.abc import Sequence
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

import torch

from twotower.recommender import TwoTower

log = logging.getLogger("twotower.serve")

MAX_FAVORITES = 5
MAX_BOOK_ID = 64
MAX_BODY_BYTES = 4096
DEFAULT_PORT = 9100


class TasteError(Exception):
    """A request the service rejects; `status` is the HTTP status to answer with."""

    def __init__(self, status: int, message: str, **extra: Any):
        super().__init__(message)
        self.status = status
        self.body = {"detail": message, **extra}


class ReaderModel:
    """A loaded M1 model and its identity, answering `taste(favorites)`."""

    def __init__(self, model_dir: str | Path):
        model_dir = Path(model_dir)
        self.model = TwoTower.load(model_dir, device="cpu")
        meta = json.loads((model_dir / "meta.json").read_text(encoding="utf-8"))
        self.model_version: str = meta["model_version"]
        self.tau = float(self.model._require_net().tau)
        self.num_books = len(self.model.items)

    def taste(self, favorites: Sequence[str]) -> dict[str, Any]:
        ids = validate_favorites(favorites)
        unknown = [book_id for book_id in ids if book_id not in self.model._row]
        if unknown:
            raise TasteError(404, "Unknown book_id values", unknown_ids=unknown)
        u = self.model.reader_vector(ids)
        if u is None:  # unreachable once every ID is known; kept as a guard
            raise TasteError(422, "No known favourites")
        if u.dim() == 1:  # "cls" readout: a single interest
            u = u[None]
        return {"model_version": self.model_version, "tau": self.tau, "interests": u.float().cpu().tolist()}


def validate_favorites(favorites: Any) -> list[str]:
    if not isinstance(favorites, list) or not 1 <= len(favorites) <= MAX_FAVORITES:
        raise TasteError(422, f"favorites must be a list of 1-{MAX_FAVORITES} book IDs")
    if not all(isinstance(f, str) and 1 <= len(f) <= MAX_BOOK_ID for f in favorites):
        raise TasteError(422, f"each favorite must be a book ID of 1-{MAX_BOOK_ID} characters")
    if len(set(favorites)) != len(favorites):
        raise TasteError(422, "favorites must be distinct")
    return list(favorites)


def make_handler(reader: ReaderModel) -> type[BaseHTTPRequestHandler]:
    class Handler(BaseHTTPRequestHandler):
        server_version = "tastebridge-reader/1"

        def do_GET(self) -> None:  # noqa: N802 (http.server naming)
            if self.path == "/health":
                self._send(200, {"status": "ok", "model_version": reader.model_version, "num_books": reader.num_books})
            else:
                self._send(404, {"detail": "Not found"})

        def do_POST(self) -> None:  # noqa: N802
            if self.path != "/taste":
                self._send(404, {"detail": "Not found"})
                return
            try:
                length = int(self.headers.get("Content-Length") or 0)
                if length > MAX_BODY_BYTES:
                    raise TasteError(413, "Request body too large")
                try:
                    body = json.loads(self.rfile.read(length) or b"null")
                except (ValueError, UnicodeDecodeError) as exc:
                    raise TasteError(400, "Request body must be JSON") from exc
                if not isinstance(body, dict) or set(body) != {"favorites"}:
                    raise TasteError(422, 'Request body must be {"favorites": [...]}')
                self._send(200, reader.taste(body["favorites"]))
            except TasteError as exc:
                self._send(exc.status, exc.body)
            except Exception:  # never leak internals; log them
                log.exception("taste failed")
                self._send(500, {"detail": "Internal error"})

        def _send(self, status: int, body: dict[str, Any]) -> None:
            payload = json.dumps(body).encode()
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)

        def log_message(self, fmt: str, *args: Any) -> None:
            log.info("%s %s", self.address_string(), fmt % args)

    return Handler


def build_server(reader: ReaderModel, host: str, port: int) -> ThreadingHTTPServer:
    return ThreadingHTTPServer((host, port), make_handler(reader))


def main(argv: Sequence[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--model-dir", default=os.environ.get("MODEL_DIR"), required="MODEL_DIR" not in os.environ)
    ap.add_argument("--host", default="127.0.0.1", help="use 0.0.0.0 in a container")
    ap.add_argument("--port", type=int, default=int(os.environ.get("PORT", DEFAULT_PORT)))
    args = ap.parse_args(argv)
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
    torch.set_num_threads(int(os.environ.get("TORCH_THREADS", "1")))
    reader = ReaderModel(args.model_dir)
    log.info(
        "serving %s (%d books, tau=%s) on %s:%d",
        reader.model_version,
        reader.num_books,
        reader.tau,
        args.host,
        args.port,
    )
    build_server(reader, args.host, args.port).serve_forever()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
