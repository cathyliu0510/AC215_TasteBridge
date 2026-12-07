# MS4 integration and submission handoff

## Presentation and demo

[MS4 deck, slide 4](https://docs.google.com/presentation/d/1qi4Es0ppFQaT7Cue53LxEb0dV5zhqnfPf4E4GMjitpc/edit#slide=id.p2) ·
[Drive video backup](https://drive.google.com/file/d/1oV40dlAJ3EnOUnfmwx3ULndbGtDBgNGS/view) ·
[Appendix A4: Taste Galaxy](https://docs.google.com/presentation/d/1qi4Es0ppFQaT7Cue53LxEb0dV5zhqnfPf4E4GMjitpc/edit#slide=id.ms4_appendix_galaxy)

The first chapter shows the connected 5,000-book app on Kubernetes. The second previews the newer Taste Galaxy frontend. The video embedded on slide 4 and the Drive
backup use the same file. Appendix A4 shows the map and its reader legend.

On December 6 (ET), the [public Kubernetes app](http://34.28.165.5/a/?api=1)
served the locked 5,000-book B2 model, but still ran the earlier frontend.
The updated Galaxy is in [the source on `main`](../../README.md#2-taste-galaxy).
To verify the frontend after a rollout, complete both shelves and look for
**Explore the Galaxy map** on **Shortlist**. The map legend should identify both
readers' picks and the five ranked suggestions. API health verifies the model
and catalogue, not the frontend revision.

## Submission and integration record

The [course requirements](https://harvard-iacs.github.io/2026-AC215/milestone4/)
called for the full `milestone4` commit hash on Canvas by December 1, 2026,
10 p.m. ET. The [GitHub branch](https://github.com/cathyliu0510/AC215_TasteBridge/tree/milestone4) and Canvas
submission are separate.

The appropriate shared baseline is `milestone3` at
`b7f9fcee3b8d259aa173b4db4b4987f32fed45cd`: it contains `main` and is 37 commits
ahead. No remote `milestone4` or open PR existed at the initial November 22 check.
The isolated integration preserves that history plus:

- CI: `jenny/ms4-ci-repro-20261121` at
  `2426f371d15c7b2420f11599ea3af9c0de3ee991`.
- UX: `jenny/ms4-first-reader-journey`, including the shelf sizing and flow repair
  at `c1876b8657c598158ec3b329665081ea7a9cde80`.
- [Application design](application-design.md), [test documentation](testing.md),
  and the evidence/status below. Main and milestone3 are preserved.

## Reproduce the actual app

### Offline fixture startup, with Docker already running

```sh
docker compose -p tastebridge-ms4-review -f compose.integration.yml up --build --wait
```

Open `http://127.0.0.1:4176/a/?api=1`. Expected health at
`http://127.0.0.1:4176/api/health`: 52 books, `sample-shelf-toy-v1`,
`hand-curated-sample-52`. This proves fixture mode only. To stop only this project,
use `docker compose -p tastebridge-ms4-review -f compose.integration.yml down`.

### Existing real B2 export, without retraining

Obtain the approved export through the documented [team DVC route](../../README.md#run-the-app)
or reuse an existing authorized local copy. Do not run training for this check.
Set `TASTEBRIDGE_ARTIFACT_DIR` to the folder containing exactly the four serving
files. Keep data/model files outside Git.

```sh
export TASTEBRIDGE_ARTIFACT_DIR="/absolute/path/to/approved/export"
uv sync --frozen --project src/backend
VERIFY_ROOT="$(mktemp -d)"
python3 tools/audit_serving_identity.py \
  --artifact-dir "$TASTEBRIDGE_ARTIFACT_DIR" \
  --lock docs/ms3/evidence/identity-handoff-20261105/artifact-lock.json \
  --out "$VERIFY_ROOT/locked-export.json"
python3 tools/verify_serving_export.py \
  --artifact-dir "$TASTEBRIDGE_ARTIFACT_DIR" \
  --out "$VERIFY_ROOT/serving" --serve
```

Expected audit status: `locked_export_verified`. Expected serving status:
`verified`, model `b2-als-gr-317756d1a1ad`, 5,000 books, data
`gr-317756d1a1ad`, fingerprint
`cb4457b668e3561692d557a44a54378966fc400719120162c2838a76258e0164`.
The serving verifier conservatively labels externally supplied input
`operator_supplied_unverified_provenance`; the separate successful lock audit
establishes its byte identity. Do not treat that label alone as provenance.

Open the printed loopback URL. It supplies ten valid catalogue IDs. Inspect both
reasons, mark both readers Interested, confirm, refresh, switch ranking modes,
then edit a favorite and request a new shortlist. Ctrl-C stops only this run's
API/relay. The verifier sends no feedback; the browser's feedback button is a
separate action and is not needed for prediction evidence.

From the repository root, create the mount point before Compose mounts
`data/artifacts` read-only at `/artifacts`. The override mounts the export from
`TASTEBRIDGE_ARTIFACT_DIR` at the nested path `/artifacts/current`.

```sh
mkdir -p data/artifacts/current
TASTEBRIDGE_UI_PORT=4196 docker compose -p tastebridge-ms4-real-review \
  -f compose.integration.yml -f compose.integration.real.yml up --build --wait
curl --fail --silent http://127.0.0.1:4196/api/health
```

Open `http://127.0.0.1:4196/a/?api=1`; verify the same model, count and fingerprint.
This command starts only frontend/backend, without pipeline or training profiles.
Stop it with `docker compose -p tastebridge-ms4-real-review -f compose.integration.yml -f compose.integration.real.yml down`.
The override rejects a missing source directory instead of creating an empty one.

## Rubric to evidence

| Required deliverable | Evidence | Current limit / action |
| --- | --- | --- |
| UI mockups, primary flow, solution/technical architecture, data-flow and sequence diagrams, API contract, code organization | [Application design](application-design.md), linked MS1/MS2/MS4 interface records | Historical mockups and fixture screenshots are labeled |
| Connected API and frontend with loading/error/empty states | Integrated source; [UX review](README.md); real-export native browser record below | Browser check uses the exact locked B2 export; not Docker |
| Frontend and API containers; one-command local startup | Component Dockerfiles, connected Compose and real-export override | YiTong verified fresh-clone Docker startup at `7f0cc45` using the mount-point step above |
| Automatic build, lint and tests | [App CI](../../.github/workflows/app-ci.yml), `make ci` | CI's system check uses the 52-book fixture |
| Unit/integration/system checks; API/backend coverage ≥50% | [Testing guide](testing.md), backend coverage/JUnit reports from Actions | Native API + relay system test is network-level; browser evidence is separate |
| Manual test instructions and current evidence | This runbook and [testing guide](testing.md) | Final branch SHA and Actions result must be checked together |
| Screenshot/demo of end-to-end model interaction | Existing labeled fixture captures; real-export local captures in the verification record | Never substitute the hosted 23-book static demo for a connected prediction |
| Submission on milestone4 and full SHA on Canvas | Remote branch / Actions links supplied in the final integration receipt | This record does not include a Canvas receipt |

## Verification record

**Repaired real-export source:**
`b26b633765d4d8df9cdfe8ad092bad14ed2e80b8`, frontend `20261122.1`.
The [sanitized verification record](integration-evidence/verification.json)
binds the model hashes, HTTP checks, actual browser observations and screenshots.
The native real-export verifier passed again on this repaired source. Both
five-book shelves hydrated, five recommendations and reader reasons rendered,
explicit choice worked and restored after refresh, and the repaired shelves
displayed compact rows with separate remove controls. No feedback was sent.
No warning/error was recorded for the final app origin; three asynchronous
listener errors were captured against the earlier stopped preview origin, with
their source unattributed. The record preserves that distinction.

![Actual Chrome shared choice using the locked 5,000-book B2 export](integration-evidence/real-choice-desktop.jpg)

![Actual repaired five-book shelves using the same real export](integration-evidence/real-shelves-desktop.jpg)

These screenshots show the native local path, not Docker, the static Site, or a
fixture. Model vectors and catalogue files are not included. The later evidence
commit changes documentation/images only; the recorded serving-source digest
identifies the application bytes that were checked.

The repaired integration at `6b92a05e991bf125d37e4170f6034c2fc1731e7d`
(CI + UX `c1876b8`) passed the full `make ci` sequence again: **124 backend tests,
99.37% coverage and 120 frontend tests**, build/release, Ruff and fixture smoke.
This run is separate from the real-export check below.

At integrated source `9b0d5f6de8a5921961b6f53d938e46053fce3475`
(CI + UX `7505acb`), `make ci` passed: **124 backend tests, 99.37% coverage,
120 frontend tests**, frontend build/release, Ruff and fixture HTTP system check.
That source passed the separate real-export HTTP contract and actual Chrome
journey on November 22. The four locked export hashes matched, with embeddings
shape 5,000 × 128 and coordinates 5,000 × 2. No training, download or cloud run
was executed.

Browser checks: ten link-supplied real IDs hydrated both shelves; five
recommendations and both readers' reasons rendered; both readers' interest enabled
explicit choice; refresh restored that choice; average reranking retained a
surviving choice; editing a favorite cleared the old decision; `Mieville` returned
seven real catalogue matches; adding Perdido Street Station restored 5/5 and a new
five-book prediction. No warning/error console entries were captured. Feedback
was not sent. This is a targeted desktop journey, not a usability study or an
exhaustive browser/accessibility test.

The Docker client could not reach `/var/run/docker.sock`. No daemon, context,
network or security setting was changed. Compose configuration expansion passed
and selected the supplied read-only real-export mount, but containers were not
built or started in this continuation. Historical MS3 container evidence is not
claimed as a fresh MS4 build.

## Fresh-clone Docker check

YiTong reported a successful real-export Compose run on a fresh clone of
`7f0cc458cfe7abe0e611f22451595633d7a1d0cf` after creating the nested mount
point. She verified health with 5,000 books and `/api/recommend` in both
ranking modes. In the browser she checked recommendations, reader reasons,
Interested and refresh, switching modes, and editing favorites.
