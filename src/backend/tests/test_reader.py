"""Two-tower mode: the backend scores with the reader service's interest vectors."""

import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import numpy as np
import pytest

from app.reader import ReaderClient, ReaderUnavailable, Taste, parse_taste
from app.recommender import combine, multi_interest_fit
from tests.conftest import FANTASY_FIVE, MYSTERY_FIVE

SAMPLE_MODEL = "sample-shelf-toy-v1"
TAU = 0.1


class FakeReader:
    """Stands in for the reader service: one interest per favourite (its item vector)."""

    def __init__(self, artifacts, model_version=SAMPLE_MODEL, fail=False):
        self.artifacts, self.model_version, self.fail = artifacts, model_version, fail
        self.calls: list[list[str]] = []

    def taste(self, favorites):
        self.calls.append(list(favorites))
        if self.fail:
            raise ReaderUnavailable("down")
        rows = [self.artifacts.index[book_id] for book_id in favorites]
        return Taste(self.model_version, TAU, self.artifacts.embeddings[rows].astype(np.float64))


def recommend(client, aggregation="least_misery"):
    return client.post(
        "/recommend",
        json={"reader_a": FANTASY_FIVE, "reader_b": MYSTERY_FIVE, "aggregation": aggregation},
    )


def test_multi_interest_fit_is_a_soft_maximum_on_the_cosine_scale():
    z = np.array([[1.0, 0.0], [0.0, 1.0], [0.6, 0.8]])
    u = np.array([[1.0, 0.0], [0.0, 1.0]])
    fit = multi_interest_fit(z, u, TAU)
    cos = z @ u.T
    assert np.allclose(fit, TAU * np.log(np.exp(cos / TAU).sum(axis=1)))
    assert np.all(fit >= cos.max(axis=1) - 1e-12)  # never below the best single interest
    assert np.all(fit <= cos.max(axis=1) + TAU * np.log(2) + 1e-12)


@pytest.mark.parametrize("aggregation", ["least_misery", "average"])
def test_recommend_uses_reader_scores_when_configured(client, aggregation):
    artifacts = client.app.state.artifacts
    reader = FakeReader(artifacts)
    client.app.state.reader = reader
    body = recommend(client, aggregation).json()

    assert reader.calls == [FANTASY_FIVE, MYSTERY_FIVE]
    fit_a = multi_interest_fit(artifacts.embeddings, reader.taste(FANTASY_FIVE).interests, TAU)
    fit_b = multi_interest_fit(artifacts.embeddings, reader.taste(MYSTERY_FIVE).interests, TAU)
    scores = combine(fit_a, fit_b, aggregation)
    seeds = {artifacts.index[i] for i in FANTASY_FIVE + MYSTERY_FIVE}
    expected = [artifacts.books[r].book_id for r in np.argsort(-scores, kind="stable") if r not in seeds][:5]
    assert [item["book"]["book_id"] for item in body["recommendations"]] == expected
    top = body["recommendations"][0]
    row = artifacts.index[top["book"]["book_id"]]
    assert top["fit_a"] == pytest.approx(round(fit_a[row], 4))
    assert top["fit_b"] == pytest.approx(round(fit_b[row], 4))


def test_reader_for_a_different_model_is_refused(client):
    client.app.state.reader = FakeReader(client.app.state.artifacts, model_version="m1-tt-other")
    response = recommend(client)
    assert response.status_code == 503
    assert "temporarily unavailable" in response.json()["detail"]


def test_unreachable_reader_returns_503(client):
    client.app.state.reader = FakeReader(client.app.state.artifacts, fail=True)
    assert recommend(client).status_code == 503


def test_without_reader_the_cosine_model_is_unchanged(client):
    assert client.app.state.reader is None
    assert recommend(client).status_code == 200


@pytest.mark.parametrize(
    "body",
    [
        [],
        {"tau": 0.1, "interests": [[1.0]]},
        {"model_version": "m", "tau": 0, "interests": [[1.0]]},
        {"model_version": "m", "tau": 0.1, "interests": []},
        {"model_version": "m", "tau": 0.1, "interests": [[1.0], [2.0, 3.0]]},
        {"model_version": "m", "tau": 0.1, "interests": [[float("nan")]]},
    ],
)
def test_malformed_reader_replies_are_rejected(body):
    with pytest.raises(ReaderUnavailable):
        parse_taste(body)


def serve_once(status: int, reply: dict):
    class Handler(BaseHTTPRequestHandler):
        def do_POST(self):  # noqa: N802
            self.rfile.read(int(self.headers["Content-Length"]))
            payload = json.dumps(reply).encode()
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)

        def log_message(self, *args):
            pass

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server


def test_client_reads_a_taste_reply_over_http():
    server = serve_once(200, {"model_version": "m1", "tau": 0.1, "interests": [[1.0, 0.0]]})
    try:
        taste = ReaderClient(f"http://127.0.0.1:{server.server_address[1]}").taste(["w_1001"])
    finally:
        server.shutdown()
    assert taste.model_version == "m1" and taste.interests.shape == (1, 2)


def test_client_turns_http_errors_and_dead_hosts_into_unavailable():
    server = serve_once(404, {"detail": "Unknown book_id values"})
    try:
        with pytest.raises(ReaderUnavailable):
            ReaderClient(f"http://127.0.0.1:{server.server_address[1]}").taste(["x"])
    finally:
        server.shutdown()
    with pytest.raises(ReaderUnavailable):
        ReaderClient("http://127.0.0.1:9", timeout=0.5).taste(["x"])
