# Read together from different devices

**Start together** on the connected TasteBridge homepage creates a private desk for two readers. Use **Copy invite** (or native **Share**, when available) and send the invitation to your friend. You are Reader A; the invitation opens Reader B. Each reader searches the same catalogue and saves five favorites independently, then marks ready. Either can close the tab and return later. Both receive the same saved shortlist, vote independently on every suggestion, and see the same highest-ranked mutual yes. If there is no mutual yes, the desk says so clearly.

The existing **Use one device** desk and its Galaxy flow remain available. Remote sessions also use the current Galaxy component and server-supplied coordinates. Ranking uses the existing `recommend()` implementation, five suggestions, and the default least-misery aggregation; it does not retrain or replace the catalogue/ALS model.

## Return, privacy, and expectations

- The creator keeps **Copy my private link** under **Switching browsers or devices?**; it opens their side on another device. The friend reopens the original invitation. Each tab remembers its own side. Opening the creator's own invitation prompts before switching sides, while unrelated invitations preserve the remembered owner desk.
- Send only the invitation to your friend. The two links grant distinct reader roles; anyone holding a link can act as that reader. Opening an invitation twice resumes Reader B rather than claiming a new seat. There are no accounts or identity claims.
- Owner return capabilities contain 256 random bits (43 base64url characters). New friend invitations use a first-party `/join#<22 characters>` link with a 128-bit, domain-separated SHA-256 derivation from the random owner capability. Older 43-character invitations still work. `/mine#…` identifies the creator's return link. The inverse owner capability cannot be derived from an invitation. The database stores token hashes. Tokens enter through a URL fragment and the API Authorization header, never the URL query/path. Incoming fragments are removed from the address bar immediately, with a temporary history-state credential allowing offline recovery; successful adoption stores the appropriate tab/device pointer and clears that temporary state. Favorites never enter shared URLs. HTML responses use `Referrer-Policy: no-referrer`; session responses are not cached.
- Before recommendations, each reader sees only their own favorites and their friend's joined/count/ready status. When both confirm readiness, explanations and Galaxy reference both readers' favorites. The UI discloses this before confirmation. Before both readers finish, API responses expose answered IDs/counts without answer values. Anyone holding a role capability can act for that role; this account-free flow does not verify human identity. The final shared outcome necessarily reveals some joint preferences.
- Ready locks five favorites for this pair. Each answer is an editable draft until **Save answer** commits it. Saved answers are final. This makes retries safe and prevents a late network request from silently reversing a later answer. Start a different pair to try new favorites or vote again.
- A pair expires seven days after creation. Expired tokens cannot read or modify it. Creating another pair purges expired session content; operators should also run the cleanup SQL below daily when traffic is low. Anonymous token hashes remain as small tombstones so expired private links cannot be reactivated by retrying creation. Copies in database backups follow the operator's retention policy.
- Lost both private links and browser storage? Start another pair; there is deliberately no account recovery or public pair directory.

The current history entry and tab remember the role being used. Back/Forward restores that entry’s desk even after opening another invitation; saved favorites still come from the server. A second desk does not overwrite an unrelated owner’s remembered return.

## Local preview

```sh
uv sync --frozen --project src/backend
node frontend/prototype/scripts/dev.mjs
```

Open `http://127.0.0.1:4176/`, then **Start together**. The launcher uses a durable SQLite file at `.integration-runtime/sessions.sqlite3`. Its default is the labeled 52-book fixture. Set `ARTIFACT_DIR` to an existing approved 5,000-book export for the real ALS catalogue. No model data is committed by this change.

SQLite is supported on a single host for development, including processes sharing that file. It is unsuitable for separate GKE pods or Cloud Run instances. In recognized Cloud Run/Kubernetes environments the app refuses a SQLite session setting. With no `SESSION_DATABASE_URL`, existing endpoints still work and session endpoints return a clear 503 setup message.

## PostgreSQL and deployment

All backend replicas must use **the same PostgreSQL database** via `SESSION_DATABASE_URL`. No sticky sessions, process memory, Redis, browser-to-browser channel, or local filesystem is involved in that mode. The store opens a short-lived connection per request. Transactions lock the session row (`SELECT … FOR UPDATE`), apply one role's action, generate the shortlist at most once, and commit all state together. Picks use revision checks; repeated picks, readiness, join and identical votes are idempotent. New pairs use client-generated stable capabilities so retrying an uncertain creation resumes the same pair.

For local PostgreSQL with Docker:

```sh
# Choose a fresh alphanumeric password. Keep it outside version control.
export SESSION_DB_PASSWORD='<your-local-password>'
docker compose -f compose.integration.yml -f compose.sessions.yml up --build
```

The database has a named volume and no published database port. Do not remove its volume if you want to keep sessions. Use the existing real-model compose override to mount the approved export.

For Cloud Run or GKE, provision an independent PostgreSQL 17 database (managed PostgreSQL or Cloud SQL) and an application role. Give it database access and CREATE on a dedicated schema for first startup. Two small tables are initialized automatically; a PostgreSQL transaction advisory lock serializes concurrent first startups. After initialization the runtime role needs SELECT/INSERT/UPDATE/DELETE on `reading_sessions` and `reading_capabilities`. Keep the database and schema consistent across deployments and replicas. Use your provider's required TLS settings, certificates, network access, connection limits, backups, and retention. A typical directly reachable DSN is:

```text
postgresql://tastebridge:<URL-encoded-password>@<database-host>:5432/tastebridge?sslmode=verify-full
```

Store the DSN in Secret Manager or a Kubernetes Secret, not in the repository, frontend, or command logs. Configure connectivity before starting the backend. Cloud SQL via private IP/VPC or an auth proxy additionally needs the corresponding network/proxy configuration; the repository does not provision a database, network, secrets, or IAM grants.

The existing Cloud Run publisher accepts `--session-database-secret <existing-secret-name>` when an operator later authorizes deployment. It adds a Secret Manager reference to the backend environment and preserves an existing reference on subsequent releases. The existing runtime service account needs permission to read that secret. The publisher does not create database connectivity; use a database endpoint already reachable from the service. Do not point it at an ephemeral local file. No production deployment was performed for this change.

The complete [GKE operator guide](../deploy/kubernetes/README.md) now includes the actual repository deployment path, required PostgreSQL Secret/TLS, HTTPS domain and managed certificate, digest-pinned rendering, backend-first rollout, readiness and an expiring two-reader verification pair. The public GKE app is unchanged; isolated kind validation is not a live production rollout.

For a custom Kubernetes installation, merge the following environment entry into **every backend replica**, using your existing database proxy/network setup:

```yaml
env:
  - name: SESSION_DATABASE_URL
    valueFrom:
      secretKeyRef:
        name: tastebridge-session-database
        key: url
```

Session startup fails if a configured database is unreachable; it never falls back to process memory. A database outage during use returns a friendly 503. Restore connectivity and refresh; persisted selections, shortlist and answers remain in the database. To preserve sessions during a code rollback, leave these tables intact. They are additive and independent of model artifacts and anonymous feedback storage.

Daily expiration cleanup (same database/schema; no capabilities or book titles needed):

```sql
BEGIN;
DELETE FROM reading_sessions WHERE expires <= EXTRACT(EPOCH FROM now());
COMMIT;
```

## Reproduce verification

```sh
make ci
# Same HTTP tests, separate app instances, against an isolated PostgreSQL test DB:
TEST_SESSION_DATABASE_URL='postgresql://…/tastebridge_test' \
  uv run --project src/backend pytest src/backend/tests/test_sessions.py -q

# Real browser entry, independent desktop/mobile storage, alternating replicas,
# one backend restart, resume, Galaxy, independent voting, and same-device regression:
npm install --prefix .integration-runtime/browser playwright@1.65.2
.integration-runtime/browser/node_modules/.bin/playwright install chromium
SESSION_DATABASE_URL='postgresql://…/tastebridge_browser_test' \
ARTIFACT_DIR='/absolute/path/to/approved/export' \
  node frontend/prototype/tools/remote-browser.mjs
```

Use an isolated browser-test database. The browser harness creates real test pairs and saves evidence under `.integration-runtime/remote-evidence/`; screenshots mask private links. It requires ports 19216–19218 and 14276 by default (override `REMOTE_API_PORT`, `REMOTE_RELAY_PORT`, `REMOTE_UI_PORT`). It never contacts production or sends invitations/messages.


See [review iterations](remote-readers-review.md) for the actual Astra Max and Claude Opus 5.5 Max critique/fix record, and [the final handoff](remote-readers-handoff.md) for Kubernetes browser and pod-replacement evidence.
