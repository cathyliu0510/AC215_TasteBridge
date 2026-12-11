"""Reader service: served interest vectors must reproduce TwoTower.score exactly."""

from __future__ import annotations

import json
import threading
import urllib.error
import urllib.request
from pathlib import Path

import pytest
import torch

from twotower.recommender import TwoTower
from twotower.serve import MAX_BODY_BYTES, ReaderModel, TasteError, build_server


@pytest.fixture
def reader(tiny_model: TwoTower, tmp_path: Path) -> ReaderModel:
    model_dir = tiny_model.save(tmp_path / "model")
    (model_dir / "meta.json").write_text(json.dumps({"model_version": "m1-tt-test"}))
    return ReaderModel(model_dir)


def backend_score(interests: list[list[float]], tau: float, z: torch.Tensor) -> torch.Tensor:
    """What the backend computes from a /taste reply: tau * logsumexp_j (u_j . z / tau)."""
    u = torch.tensor(interests)
    return tau * torch.logsumexp(u @ z.T / tau, dim=0)


def test_served_scores_reproduce_offline_scores(reader: ReaderModel, tiny_model: TwoTower):
    z = torch.from_numpy(tiny_model.item_vectors())
    for favorites in (list(tiny_model.items[:5]), list(tiny_model.items[7:9]), [tiny_model.items[3]]):
        reply = reader.taste(favorites)
        served = backend_score(reply["interests"], reply["tau"], z).numpy()
        assert served == pytest.approx(tiny_model.score(favorites), abs=1e-5)


def test_reply_carries_model_identity_and_one_interest_per_favourite(reader: ReaderModel, tiny_model: TwoTower):
    reply = reader.taste(list(tiny_model.items[:3]))
    assert reply["model_version"] == "m1-tt-test"
    assert reply["tau"] == pytest.approx(tiny_model.p.tau)
    assert len(reply["interests"]) == 3 and len(reply["interests"][0]) == tiny_model.p.dim


def test_unknown_books_are_listed(reader: ReaderModel, tiny_model: TwoTower):
    with pytest.raises(TasteError) as err:
        reader.taste([tiny_model.items[0], "not-a-book", "also-missing"])
    assert err.value.status == 404
    assert err.value.body["unknown_ids"] == ["not-a-book", "also-missing"]


@pytest.mark.parametrize("favorites", [[], ["a"] * 6, ["a", "a"], [1], ["x" * 65], "w00"])
def test_invalid_favourites_are_rejected(reader: ReaderModel, favorites):
    with pytest.raises(TasteError) as err:
        reader.taste(favorites)
    assert err.value.status == 422


@pytest.fixture
def base_url(reader: ReaderModel):
    server = build_server(reader, "127.0.0.1", 0)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    yield f"http://127.0.0.1:{server.server_address[1]}"
    server.shutdown()
    server.server_close()


def call(url: str, body: bytes | None = None) -> tuple[int, dict]:
    request = urllib.request.Request(url, data=body, headers={"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(request, timeout=5) as reply:
            return reply.status, json.load(reply)
    except urllib.error.HTTPError as exc:
        return exc.code, json.load(exc)


def test_http_taste_and_health(base_url: str, tiny_model: TwoTower):
    status, body = call(base_url + "/health")
    assert status == 200 and body["model_version"] == "m1-tt-test" and body["num_books"] == len(tiny_model.items)
    status, body = call(base_url + "/taste", json.dumps({"favorites": list(tiny_model.items[:2])}).encode())
    assert status == 200 and len(body["interests"]) == 2


@pytest.mark.parametrize(
    ("path", "body", "status"),
    [
        ("/taste", b"not json", 400),
        ("/taste", json.dumps({"favorites": ["w00"], "extra": 1}).encode(), 422),
        ("/taste", json.dumps({"favorites": ["missing"]}).encode(), 404),
        ("/taste", b"x" * (MAX_BODY_BYTES + 1), 413),
        ("/elsewhere", b"{}", 404),
    ],
)
def test_http_errors(base_url: str, path: str, body: bytes, status: int):
    assert call(base_url + path, body)[0] == status
