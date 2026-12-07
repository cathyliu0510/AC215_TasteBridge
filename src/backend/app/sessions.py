"""Durable, capability-scoped two-reader sessions; no per-process session state.

SQLite is for a single host. PostgreSQL is required for multiple replicas.
Every action locks the session, including creation of its immutable shortlist.
"""
import base64
import hashlib
import json
import re
import sqlite3
import time
from contextlib import contextmanager
from pathlib import Path
from typing import Annotated, Literal

import psycopg
from fastapi import APIRouter, Header, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.recommend_service import recommend
from app.schemas import BookId, RecommendRequest

TOKEN = re.compile(r"^[A-Za-z0-9_-]{43}$")
TTL = 7 * 24 * 60 * 60
router = APIRouter(prefix="/sessions", tags=["sessions"])


def digest(token):
    if not TOKEN.fullmatch(token):
        raise HTTPException(404, "This private link is invalid or has expired.")
    return hashlib.sha256(token.encode()).hexdigest()


def invitation_for(owner):
    raw = hashlib.sha256(f"tastebridge:friend:v1:{owner}".encode()).digest()
    return base64.urlsafe_b64encode(raw).decode().rstrip("=")


class Create(BaseModel):
    model_config = ConfigDict(extra="forbid")
    owner: str = Field(pattern=TOKEN.pattern)


class Action(BaseModel):
    model_config = ConfigDict(extra="forbid")
    kind: Literal["join", "picks", "ready", "vote"]
    revision: int = Field(default=0, ge=0)
    picks: list[BookId] = Field(default_factory=list, max_length=5)
    book_id: BookId | None = None
    vote: Literal["yes", "no", "unsure"] | None = None

    @field_validator("picks")
    @classmethod
    def distinct(cls, ids):
        if len(set(ids)) != len(ids):
            raise ValueError("Choose different books")
        return ids


class SessionStore:
    def __init__(self, url):
        self.url = url
        self.pg = url.startswith(("postgresql://", "postgres://"))
        if not self.pg:
            Path(url).parent.mkdir(parents=True, exist_ok=True)
        with self.connection() as db:
            if self.pg:
                db.execute("SELECT pg_advisory_xact_lock(21520261207)")
                existing = db.execute("SELECT to_regclass('reading_sessions'), to_regclass('reading_capabilities')").fetchone()
                if all(existing):
                    return
            db.execute("CREATE TABLE IF NOT EXISTS reading_sessions ("
                       "owner TEXT PRIMARY KEY, invite TEXT UNIQUE NOT NULL, "
                       "expires BIGINT NOT NULL, body TEXT NOT NULL)")
            db.execute("CREATE TABLE IF NOT EXISTS reading_capabilities (token TEXT PRIMARY KEY, owner TEXT NOT NULL)")

    @contextmanager
    def connection(self):
        db = psycopg.connect(self.url, connect_timeout=5) if self.pg else sqlite3.connect(self.url, timeout=10)
        try:
            if not self.pg:
                db.execute("BEGIN IMMEDIATE")
            yield db
            db.commit()
        except BaseException:
            db.rollback()
            raise
        finally:
            db.close()

    def sql(self, db, query, values=()):
        return db.execute(query if self.pg else query.replace("%s", "?"), values)

    def create(self, owner, invite):
        if owner == invite:
            raise HTTPException(422, "Use separate private links for each reader.")
        expires = int(time.time()) + TTL
        state = {"picks": [[], []], "ready": [False, False], "joined": [True, False],
                 "revisions": [0, 0], "votes": [{}, {}], "result": None}
        with self.connection() as db:
            # Retain anonymous capability hashes as tombstones: expired links
            # must never regain access through a retried creation request.
            claimed = self.sql(db, "SELECT owner FROM reading_capabilities WHERE token=%s", (digest(owner),)).fetchone()
            if claimed and claimed[0] == digest(owner):
                previous = self.sql(db, "SELECT expires FROM reading_sessions WHERE owner=%s", (digest(owner),)).fetchone()
                if previous is None or previous[0] <= time.time():
                    raise HTTPException(409, "This pair has expired. Start a new pair with new private links.")
            self.sql(db, "DELETE FROM reading_sessions WHERE expires < %s", (int(time.time()),))
            for token in (owner, invite):
                self.sql(db, "INSERT INTO reading_capabilities VALUES (%s,%s) ON CONFLICT (token) DO NOTHING", (digest(token), digest(owner)))
                assigned = self.sql(db, "SELECT owner FROM reading_capabilities WHERE token=%s", (digest(token),)).fetchone()[0]
                if assigned != digest(owner):
                    raise HTTPException(409, "That private link already belongs to another pair. Start a new pair.")
            self.sql(db, "INSERT INTO reading_sessions VALUES (%s,%s,%s,%s) "
                     "ON CONFLICT (owner) DO NOTHING", (digest(owner), digest(invite), expires, json.dumps(state)))
            row = self.sql(db, "SELECT invite FROM reading_sessions WHERE owner=%s", (digest(owner),)).fetchone()
            if row[0] != digest(invite):
                raise HTTPException(409, "Creation already completed with a different invitation.")

    def access(self, token, artifacts, action=None):
        key = digest(token)
        with self.connection() as db:
            row = self.sql(db, "SELECT owner,invite,expires,body FROM reading_sessions "
                           "WHERE owner=%s OR invite=%s" + (" FOR UPDATE" if self.pg else ""), (key, key)).fetchone()
            if row is None or row[2] <= time.time():
                raise HTTPException(404, "This private link is invalid or has expired. Ask your friend for a new invitation.")
            role = 0 if row[0] == key else 1
            state = json.loads(row[3])
            if action:
                self.apply(state, role, action, artifacts)
                self.sql(db, "UPDATE reading_sessions SET body=%s WHERE owner=%s", (json.dumps(state), row[0]))
            result = state["result"]
            mutual = [r["book"]["book_id"] for r in result["recommendations"]
                      if all(v.get(r["book"]["book_id"]) == "yes" for v in state["votes"])] if result else []
            complete = bool(result) and all(len(v) == len(result["recommendations"]) for v in state["votes"])
            choice = mutual[0] if complete and mutual else None
            return {"role": role, "expires_at": row[2], "picks": state["picks"][role],
                    "books": [artifacts.books[artifacts.index[i]].model_dump() for i in state["picks"][role]
                              if i in artifacts.index],
                    "revision": state["revisions"][role], "ready": state["ready"][role],
                    "friend": {"joined": state["joined"][1-role], "count": len(state["picks"][1-role]),
                               "ready": state["ready"][1-role], "votes": len(state["votes"][1-role])},
                    "result": result, "votes": state["votes"][role], "mutual": mutual if complete else [],
                    "complete": complete,
                    "choice": choice}

    def apply(self, state, role, action, artifacts):
        if action.kind == "join":
            state["joined"][role] = True
        elif action.kind == "picks":
            if state["picks"][role] == action.picks:
                return  # a repeated delivery is harmless, even after ready
            if state["ready"][role]:
                raise HTTPException(409, "Your five books are locked. Start a new pair to change them.")
            if action.revision != state["revisions"][role]:
                raise HTTPException(409, "Another tab updated your books. Refresh to see the saved selection.")
            if any(i not in artifacts.index for i in action.picks):
                raise HTTPException(422, "A book is unavailable. Search the catalogue again.")
            state["picks"][role] = action.picks
            state["revisions"][role] += 1
        elif action.kind == "ready":
            if len(state["picks"][role]) != 5:
                raise HTTPException(422, "Choose five books before marking ready.")
            if action.revision != state["revisions"][role]:
                raise HTTPException(409, "Your books changed in another tab. Refresh before confirming.")
            state["ready"][role] = True
            if all(state["ready"]) and not state["result"]:
                if any(i not in artifacts.index for picks in state["picks"] for i in picks):
                    raise HTTPException(409, "The catalogue changed. Start a new pair to choose current books.")
                state["result"] = recommend(artifacts, RecommendRequest(
                    reader_a=state["picks"][0], reader_b=state["picks"][1], k=5)).model_dump(mode="json")
        elif action.kind == "vote":
            ids = [r["book"]["book_id"] for r in (state["result"] or {}).get("recommendations", [])]
            if action.book_id not in ids or action.vote is None:
                raise HTTPException(422, "Vote on a book in your shared shortlist.")
            # Immutable answers avoid late network retries overwriting newer intent.
            old = state["votes"][role].get(action.book_id)
            if old and old != action.vote:
                raise HTTPException(409, "That answer is already saved. Start a new pair to vote again.")
            state["votes"][role][action.book_id] = action.vote


def store(request):
    value = request.app.state.session_store
    if value is None:
        raise HTTPException(503, "Shared sessions need a database. The same-device desk is available.")
    return value


def capability(authorization):
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(404, "This private link is invalid or has expired.")
    return authorization[7:]


@router.post("")
def create(body: Create, request: Request, response: Response):
    response.headers["Cache-Control"] = "no-store"
    store(request).create(body.owner, invitation_for(body.owner))
    return store(request).access(body.owner, request.app.state.artifacts)


@router.get("/current")
def current(request: Request, response: Response, authorization: Annotated[str | None, Header()] = None):
    response.headers["Cache-Control"] = "no-store"
    return store(request).access(capability(authorization), request.app.state.artifacts)


@router.post("/current")
def action(body: Action, request: Request, response: Response, authorization: Annotated[str | None, Header()] = None):
    response.headers["Cache-Control"] = "no-store"
    return store(request).access(capability(authorization), request.app.state.artifacts, body)
