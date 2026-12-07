# Remote readers implementation handoff

Two readers previously had to share one tab. The connected homepage now offers **Start together**: share a private invitation, pick five books independently, mark ready, receive one saved shortlist, answer all suggestions independently, and receive the same highest-ranked mutual yes. Either reader can leave and return later. **Use one device** keeps the existing desk; both flows retain the current Galaxy and existing catalogue/ALS ranking.

Implementation branch: `feat/remote-readers`, continuing the initial remote-reader implementation at `c01abf9` (whose main base was `690acd9`). No main merge or production deployment is part of this change. [Current review branch](https://github.com/cathyliu0510/AC215_TasteBridge/tree/feat/remote-readers).

## What changed

- `src/backend/app/sessions.py`: account-free role capabilities, seven-day expiration, durable session content, independent revisions, transaction locks, stored recommendation/model identity, explicitly saved per-reader answers, and shared outcome. PostgreSQL supports independent replicas; SQLite supports local development. Expired content is deleted and capability hashes remain to prevent old links from being reactivated.
- `frontend/prototype/src/a/desk-remote.mjs`: compact 128-bit friend invitations and distinct owner return links, preserved per-tab roles, persisted picks, own readiness and friend progress, server-authoritative shared results, current Galaxy component, independent voting, clear no-match state, retry/reconnect, invalid-link recovery, stale-response guards, keyboard focus, live feedback, mobile layouts, copy/share controls. Opening an invalid invitation preserves the last valid remembered pair.
- Frontend relay: session route allowlist, Authorization forwarding, no browser cookie forwarding, no-store responses and no-referrer HTML.
- Launcher/Compose: durable local preview; optional PostgreSQL overlay. Cloud Run publisher: optional reference to an existing session-database secret, preserved across releases. Cloud/Kubernetes configuration refuses ephemeral SQLite.

[User guide, database setup, expiration cleanup and verification commands](remote-readers.md).

## Evidence

| Check | Result |
| --- | --- |
| App CI (`make ci`) | Backend lint, 139 backend tests with approximately 98% coverage, frontend build/release verification, 158 frontend tests, and real API/relay fixture smoke passed. |
| PostgreSQL HTTP suite + deployment guards | 25 tests and 13 unittest subtests passed against local PostgreSQL 17. Includes concurrent readiness/voting through separate app instances, idempotent retries, role scope, stale revisions, expiry/non-reactivation and app restart. |
| GKE rendering/preflight | 11 tests and 21 subtests pass; all 10 production resources validate against upstream Kubernetes and published GKE CRD schemas. |
| Actual browser entry, 5,000-book ALS export | Independent desktop/mobile contexts; private invite; fresh-browser owner return; delayed older poll; partial save/refresh; Reader A leaves before Reader B finishes; offline recovery; alternating API replicas; backend restart; identical shortlist; Galaxy; independent voting; identical final result; duplicate/invalid links; remembered-pair recovery; existing same-device voting/choice. No browser JavaScript errors. |
| Actual isolated Kubernetes install | Owned local kind namespace; two backend replicas and real frontend Service; PostgreSQL pod and both backend pods replaced; same PVC and saved progress/results retained; readiness 503 versus liveness 200 during database loss. [Receipt](remote-readers-evidence/kubernetes-result.json). |

The machine-readable [browser result](remote-readers-evidence/result.json) records the exact model fingerprint, frontend bundle hash and actual Kubernetes pod identities, request counts and backend source hashes. Both tested backend images match the current session implementation. The native two-process receipt is included separately as [native browser result](remote-readers-evidence/native-result.json). [CI output](remote-readers-evidence/ci.txt), [final frontend output](remote-readers-evidence/frontend.txt), and [PostgreSQL/deployment tests](remote-readers-evidence/postgres-and-deploy.txt) are included. Screenshots mask private link fields:

- [Mobile invitation](remote-readers-evidence/00-invite-mobile.png)
- [Invitation](remote-readers-evidence/01-invite-desktop.png)
- [Mobile join](remote-readers-evidence/02-join-mobile.png)
- [Shared Galaxy](remote-readers-evidence/03-shared-galaxy.png)
- [Shared result on mobile](remote-readers-evidence/04-shared-result-mobile.png)
- [Same-device result](remote-readers-evidence/05-same-device.png)
- [Editable answer before saving](remote-readers-evidence/06-draft-answer.png)

## Operating requirements and verification limits

The existing hosted App CI workflow remains unchanged: the connected GitHub OAuth credential cannot update workflow files. New Kubernetes rendering/preflight tests are repeatable via `make ci-kubernetes`; their local receipts are included. Adding that hosted job needs workflow permission.

Every deployed backend must use the same PostgreSQL database and schema. Set `SESSION_DATABASE_URL` through a secret, initialize the tables, and configure network/TLS access as described in the guide. The repository does not provision a managed database, network, secrets or IAM. The current deployed site has not been updated.

Browser tests use real HTTP and browser contexts on one computer, including a 390px mobile viewport and two actual backend processes. The final flow also ran against an actual local Kubernetes install with pod replacement. It does not prove a production GKE/Cloud Run rollout, physical-device sharing, native mobile share sheets, or a screen-reader audit. Keyboard skip/focus behavior is exercised; production connectivity and accessibility testing on target devices remain release checks. No external invitations, group messages, email, main merges, or production writes were performed.


[Actual model selections, Claude rounds, findings and revisions](remote-readers-review.md) · [GKE deployment prerequisites and commands](../deploy/kubernetes/README.md) · [GKE schema receipt](remote-readers-evidence/gke-schema-validation.json). New friend links use 22-character capabilities; older 43-character links remain compatible.
