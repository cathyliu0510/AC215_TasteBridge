"""HTTP contract, concurrent replicas, expiration and restart recovery.

Run against PostgreSQL too with TEST_SESSION_DATABASE_URL set to an isolated DB.
"""
import os
import secrets
from unittest.mock import patch
from concurrent.futures import ThreadPoolExecutor

import pytest
from fastapi.testclient import TestClient

from app.config import DEFAULT_ARTIFACT_DIR, Settings
from app.main import create_app
from app.sessions import digest, invitation_for
from tests.conftest import FANTASY_FIVE, MYSTERY_FIVE


@pytest.fixture
def pair(tmp_path):
    url = os.getenv("TEST_SESSION_DATABASE_URL", str(tmp_path / "sessions.sqlite3"))
    settings = Settings(str(DEFAULT_ARTIFACT_DIR), tmp_path / "feedback", ("*",), url)
    with TestClient(create_app(settings)) as a, TestClient(create_app(settings)) as b:
        owner = secrets.token_urlsafe(32)
        caps = {"owner": owner, "invite": invitation_for(owner)}
        assert a.post("/sessions", json={"owner": caps["owner"]}).status_code == 200
        yield a, b, caps, settings


def headers(token):
    return {"Authorization": f"Bearer {token}"}


def get(client, token):
    return client.get("/sessions/current", headers=headers(token))


def act(client, token, **body):
    return client.post("/sessions/current", headers=headers(token), json=body)


def prepared(pair):
    a, b, caps, _ = pair
    for client, token, picks in ((a, caps["owner"], FANTASY_FIVE), (b, caps["invite"], MYSTERY_FIVE)):
        assert act(client, token, kind="join").status_code == 200
        assert act(client, token, kind="picks", picks=picks).status_code == 200
    return a, b, caps


def test_join_picks_readiness_are_role_scoped_and_idempotent(pair):
    a, b, caps, _ = pair
    first = get(a, caps["owner"])
    assert first.headers["cache-control"] == "no-store"
    assert first.json()["role"] == 0
    assert not first.json()["friend"]["joined"]
    for _ in range(2):
        assert act(b, caps["invite"], kind="join").json()["role"] == 1
    assert not get(a, caps["owner"]).json()["friend"]["joined"]
    assert a.post("/sessions", json={"owner": caps["owner"]}).status_code == 200
    for _ in range(2):
        own = act(a, caps["owner"], kind="picks", picks=FANTASY_FIVE).json()
        assert own["revision"] == 1
    friend = get(b, caps["invite"]).json()
    assert friend["picks"] == [] and friend["friend"]["count"] == 5
    assert "books" not in friend["friend"]
    assert act(a, caps["owner"], kind="ready", revision=1).json()["ready"]
    assert get(b, caps["invite"]).json()["result"] is None
    assert act(a, caps["owner"], kind="picks", picks=FANTASY_FIVE[:4], revision=1).status_code == 409
    assert act(b, caps["invite"], kind="picks", picks=MYSTERY_FIVE, role=0).status_code == 422


def test_two_replicas_ready_concurrently_generate_one_persisted_result_and_resume(pair):
    a, b, caps = prepared(pair)
    with ThreadPoolExecutor(2) as pool:
        futures = [pool.submit(act, client, token, kind="ready", revision=1)
                   for client, token in ((a, caps["owner"]), (b, caps["invite"]))]
        assert all(f.result().status_code == 200 for f in futures)
    result = get(a, caps["owner"]).json()["result"]
    assert result and result == get(b, caps["invite"]).json()["result"]
    assert len(result["recommendations"]) == 5
    with TestClient(create_app(pair[3])) as restarted:
        assert get(restarted, caps["owner"]).json()["result"] == result
        with patch("app.sessions.recommend", side_effect=AssertionError("A saved shortlist must never regenerate")):
            assert act(restarted, caps["invite"], kind="ready", revision=1).json()["result"] == result
    ids = [r["book"]["book_id"] for r in result["recommendations"]]
    for client, token in ((a, caps["owner"]), (b, caps["invite"])):
        for index, book_id in enumerate(ids):
            body = dict(kind="vote", book_id=book_id, vote="yes" if index == 1 else "no")
            assert act(client, token, **body).status_code == 200
            assert act(client, token, **body).status_code == 200
    aa, bb = get(a, caps["owner"]).json(), get(b, caps["invite"]).json()
    assert aa["choice"] == bb["choice"] == ids[1]
    assert aa["complete"] and bb["complete"]
    assert act(a, caps["owner"], kind="vote", book_id=ids[0], vote="yes").status_code == 409


def test_stale_tab_cannot_overwrite_and_invalid_inputs_leave_progress_intact(pair):
    a, b, caps, _ = pair
    token = caps["owner"]
    assert act(a, token, kind="picks", picks=FANTASY_FIVE[:1]).status_code == 200
    assert act(b, token, kind="picks", picks=FANTASY_FIVE[:2]).status_code == 409
    assert act(a, token, kind="ready", revision=1).status_code == 422
    assert act(a, token, kind="picks", picks=["missing"], revision=1).status_code == 422
    assert act(a, token, kind="picks", picks=[FANTASY_FIVE[0]]*2, revision=1).status_code == 422
    assert act(a, token, kind="vote", book_id=FANTASY_FIVE[0], vote="yes").status_code == 422
    assert get(a, token).json()["picks"] == FANTASY_FIVE[:1]
    assert a.get("/sessions/current").status_code == 404
    assert get(a, "invalid").status_code == 404
    assert get(a, secrets.token_urlsafe(32)).status_code == 404


def test_capability_collision_is_rejected_and_expiration_is_enforced(pair):
    a, _, caps, _ = pair
    assert a.post("/sessions", json={"owner": caps["invite"]}).status_code == 409
    store = a.app.state.session_store
    with store.connection() as db:
        store.sql(db, "UPDATE reading_sessions SET expires=0 WHERE owner=%s", (digest(caps["owner"]),))
    assert get(a, caps["owner"]).status_code == 410
    assert act(a, caps["invite"], kind="join").status_code == 410
    other = {"owner": secrets.token_urlsafe(32), "invite": secrets.token_urlsafe(32)}
    assert a.post("/sessions", json={"owner": other["owner"]}).status_code == 200
    with store.connection() as db:
        assert store.sql(db, "SELECT owner FROM reading_sessions WHERE owner=%s", (digest(caps["owner"]),)).fetchone() is None
        assert store.sql(db, "SELECT owner FROM reading_capabilities WHERE owner=%s", (digest(caps["owner"]),)).fetchone() is not None
    assert a.post("/sessions", json={"owner": caps["owner"]}).status_code == 409
    assert get(a, caps["invite"]).status_code == 410


def test_no_mutual_yes_is_a_completed_shared_outcome(pair):
    a, b, caps = prepared(pair)
    for client, token in ((a, caps["owner"]), (b, caps["invite"])):
        response = act(client, token, kind="ready", revision=1)
    for client, token in ((a, caps["owner"]), (b, caps["invite"])):
        for row in response.json()["result"]["recommendations"]:
            assert act(client, token, kind="vote", book_id=row["book"]["book_id"], vote="unsure").status_code == 200
    outcome = get(a, caps["owner"]).json()
    assert outcome["complete"] and outcome["choice"] is None and outcome["mutual"] == []


def test_unconfigured_sessions_fail_clearly_without_breaking_same_device(client):
    assert client.get("/ready").json() == {"status": "ok", "sessions": "disabled"}
    assert client.get("/sessions/current", headers=headers(secrets.token_urlsafe(32))).status_code == 503
    assert client.get("/health").status_code == 200
    assert client.post("/recommend", json={"reader_a": FANTASY_FIVE, "reader_b": MYSTERY_FIVE}).status_code == 200


def test_transient_database_error_is_friendly_and_does_not_expose_credentials(pair, monkeypatch):
    import sqlite3
    a, _, caps, _ = pair

    def unavailable():
        raise sqlite3.OperationalError("sensitive connection details")

    monkeypatch.setattr(a.app.state.session_store, "connection", unavailable)
    response = get(a, caps["owner"])
    assert response.status_code == 503
    assert "sensitive" not in response.text
    assert response.headers["cache-control"] == "no-store"


def test_two_readers_can_vote_concurrently_without_losing_either_answer(pair):
    a, b, caps = prepared(pair)
    for client, token in ((a, caps["owner"]), (b, caps["invite"])):
        result = act(client, token, kind="ready", revision=1).json()["result"]
    for row in result["recommendations"]:
        with ThreadPoolExecutor(2) as pool:
            futures = [pool.submit(act, client, token, kind="vote", book_id=row["book"]["book_id"], vote="yes")
                       for client, token in ((a, caps["owner"]), (b, caps["invite"]))]
            assert all(f.result().status_code == 200 for f in futures)
        progress = get(a, caps["owner"]).json()
        if not progress["complete"]:
            assert progress["mutual"] == []
    assert get(a, caps["owner"]).json()["choice"] == result["recommendations"][0]["book"]["book_id"]
    assert get(a, caps["owner"]).json()["friend"]["votes"] == 5


def test_compact_invite_is_friend_only_and_legacy_links_remain_valid(pair):
    a, b, old, _ = pair
    owner = secrets.token_urlsafe(32)
    created = a.post("/sessions", json={"owner": owner, "invite_version": 2}).json()
    invite = created["invitation"]
    assert len(invite) == 22 and len(owner) == 43
    friend = get(b, invite).json()
    assert friend["role"] == 1 and friend["invitation"] is None
    assert get(a, owner).json()["invitation"] == invite
    assert len(get(a, old["owner"]).json()["invitation"]) == 22
    assert get(b, get(a, old["owner"]).json()["invitation"]).json()["role"] == 1
    assert get(b, old["invite"]).json()["role"] == 1
    assert a.post("/sessions", json={"owner": invite, "invite_version": 2}).status_code == 422


def test_readiness_tracks_database_without_changing_liveness(pair, monkeypatch):
    import sqlite3
    a, _, _, _ = pair
    assert a.get("/ready").json()["sessions"] in ("sqlite", "postgresql")

    def unavailable():
        raise sqlite3.OperationalError("internal connection details")
    monkeypatch.setattr(a.app.state.session_store, "connection", unavailable)
    assert a.get("/ready").status_code == 503
    assert a.get("/health").status_code == 200


def test_answer_values_are_not_returned_before_both_readers_finish(pair):
    a, b, caps = prepared(pair)
    for client, token in ((a, caps["owner"]), (b, caps["invite"])):
        result = act(client, token, kind="ready", revision=1).json()["result"]
    book_id = result["recommendations"][0]["book"]["book_id"]
    response = act(b, caps["invite"], kind="vote", book_id=book_id, vote="yes").json()
    assert response["votes"] == {} and response["answered"] == [book_id]
    assert get(a, caps["owner"]).json()["votes"] == {}
    assert get(b, caps["invite"]).json()["votes"] == {}


def test_legacy_and_compact_invites_share_one_friend_and_expire_together(pair):
    a, b, caps, _ = pair
    compact = get(a, caps["owner"]).json()["invitation"]
    assert len(caps["invite"]) == 43 and len(compact) == 22
    assert act(b, caps["invite"], kind="picks", picks=MYSTERY_FIVE[:2]).status_code == 200
    assert get(a, compact).json()["picks"] == MYSTERY_FIVE[:2]
    assert get(a, caps["owner"]).json()["picks"] == []
    store = a.app.state.session_store
    with store.connection() as db:
        store.sql(db, "UPDATE reading_sessions SET expires=0 WHERE owner=%s", (digest(caps["owner"]),))
    assert get(b, caps["invite"]).status_code == 410
    assert get(b, compact).status_code == 410


def test_replayed_creation_cannot_extend_or_reactivate_expiring_capabilities(pair):
    a, b, caps, _ = pair
    assert act(b, caps["invite"], kind="picks", picks=MYSTERY_FIVE[:2]).status_code == 200
    store = a.app.state.session_store
    with store.connection() as db:
        store.sql(db, "UPDATE reading_sessions SET expires=1001 WHERE owner=%s", (digest(caps["owner"]),))
    with patch("app.sessions.time.time", side_effect=[1000, 1000, 1002, 1002]):
        store.create(caps["owner"], caps["invite"])
    with store.connection() as db:
        expires, body = store.sql(db, "SELECT expires,body FROM reading_sessions WHERE owner=%s", (digest(caps["owner"]),)).fetchone()
    assert expires == 1001
    import json
    assert json.loads(body)["picks"][1] == MYSTERY_FIVE[:2]
    with patch("app.sessions.time.time", return_value=1002):
        assert get(a, caps["owner"]).status_code == 410
        assert get(b, caps["invite"]).status_code == 410


def test_two_replicas_can_retry_the_same_new_creation_concurrently(pair):
    a, b, _, _ = pair
    owner = secrets.token_urlsafe(32)
    with ThreadPoolExecutor(2) as pool:
        responses = list(pool.map(lambda client: client.post("/sessions", json={"owner": owner, "invite_version": 2}), (a, b)))
    assert all(response.status_code == 200 for response in responses)
    assert responses[0].json()["expires_at"] == responses[1].json()["expires_at"]
    assert responses[0].json()["invitation"] == responses[1].json()["invitation"]
