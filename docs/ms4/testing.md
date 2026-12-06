# MS4 application CI and testing

The [MS4 requirements](https://harvard-iacs.github.io/2026-AC215/milestone4/)
call for automatic builds, lint, unit/integration/system checks, and at least
50% API/backend coverage. [App CI](../../.github/workflows/app-ci.yml) runs on
every branch push and on pull requests targeting `main`, `milestone3` or
`milestone4`. Push runs check that branch's commit; pull-request runs check
GitHub's proposed merge commit. There are no path filters or skipped test failures.

This suite checks the **committed 52-book toy fixture**
(`sample-shelf-toy-v1`, `hand-curated-sample-52`). It does not download Goodreads,
retrieve DVC artifacts, train a model or access cloud services. Its results do
not establish recommendation quality or verify the team's 5,000-book B2 export.

## Reproduce from a fresh checkout

Install Node **24.3.0**, Python **3.12** and uv **0.12.10**, then run from the
repository root:

```sh
make ci
```

This installs the backend's locked dependencies with `uv sync --frozen` and
runs the same checks used by Actions. Ruff **0.14.5** is an isolated tool;
application dependencies and lockfiles are unchanged. The frontend uses Node's
built-in test runner and requires no npm packages. The first run needs network
access for tools and locked Python packages. No credentials or environment file
are required. On Windows, run these Make targets in a POSIX shell with `make`
(for example WSL); the CI runner is Ubuntu 24.04.

| Command | What fails the check |
| --- | --- |
| `make ci-lint` | Ruff's default `E4`, `E7`, `E9`, `F` rules on backend code/tests and the new smoke runner |
| `make ci-backend` | A failed backend test or coverage below 70% (50% in MS4; raised for MS5) across **all `app` modules**, including routers |
| `make ci-frontend` | Frontend build/release validation or a failed `tools/verify-*.mjs` test |
| `make ci-smoke` | Failure of the actual local API + frontend relay contract or full-shelf request/feedback checks; run after backend setup and frontend build |

Backend tests cover artifact validation/identity, configuration, catalogue search,
ranking, health, recommendations, request logging, feedback and error responses.
They use FastAPI's TestClient for API integration and temporary files for feedback.
Coverage's gate (70% since MS5; [coverage notes](../ms5/test-coverage.md)) is configured in
[`src/backend/pyproject.toml`](../../src/backend/pyproject.toml), so the existing
`uv run pytest --cov` command from `src/backend` enforces it too.

Frontend tests cover API mapping, request cancellation, state/session recovery,
reader handoff, shared choices, startup/shutdown and relay behavior. The build
assembles the editable frontend into standalone routes; release validation parses
the bundled JavaScript and checks metadata/navigation.

## HTTP system check

[`tools/ci_smoke.py`](../../tools/ci_smoke.py) starts this checkout's FastAPI service
and Node frontend server on automatically selected loopback ports. It explicitly
selects the committed fixture, regardless of an ambient `ARTIFACT_DIR`. It reuses
the existing [app contract smoke checks](../../deploy/cloud-run/smoke.py) without
calling that script's Docker or cloud entry points, then checks the UI's full
five-favorites-per-reader request in both ranking modes.

The check covers the root redirect to connected A, frontend health, search/book
details, exact artifact identity, both aggregations, unique results excluding
favorites, per-reader reasons, score/coordinate consistency, private-route 404s,
and one explicit feedback request persisted to a temporary file. Only the two
child processes created by this check are stopped; their logs and feedback file
are removed when it exits.

This is a network-level system test. It does **not** drive a browser or assert
visual layout. The frontend tests also execute page logic in a test harness;
fresh browser interaction and screenshots remain a separate verification step.

## Model package CI

Two more workflows test the ML code that App CI does not cover. Both run on pushes
and pull requests that touch their folders:

- [Evaluation CI](../../.github/workflows/evaluation.yml) covers the offline
  evaluator, `src/evaluation`.
- [Two-tower CI](../../.github/workflows/twotower.yml) covers the M1 two-tower
  package, `src/models/twotower`. That package trains on Vertex AI and runs every
  step of the Vertex pipeline. The workflow has two jobs:
  - **test**: ruff lint and format check, mypy, then 48 pytest tests with a
    coverage gate of **70%** (the MS5 level; 92% at the time of writing). The tests
    are unit tests of the model invariants, integration tests (the team evaluator
    with M1 registered, and resume from checkpoints) and CLI end-to-end runs on
    synthetic data. They need no DVC data, GPU, W&B or Google login.
  - **image**: builds the package's Dockerfile with CPU torch (no push), then
    smoke-tests the callable entrypoint: imports, `train --help`,
    `steps --help`, `export --help`, and the stamped `GIT_COMMIT`.

Reproduce the test job from `src/models/twotower/`:

```sh
uv tool run --from ruff==0.14.5 ruff check .
uv tool run --from ruff==0.14.5 ruff format --check .
uv sync --locked --extra cpu
uv run --extra cpu mypy
uv run --extra cpu pytest --cov --cov-fail-under=70
```

## Reports and limits

Backend coverage is printed in the job log. Coverage XML and JUnit results are
written to the ignored `.integration-runtime/ci/` directory. Actions retains only
those two reports as `backend-coverage-and-tests` for seven days, even when a later
check fails. Runtime logs, feedback, browser state, data and model exports are not
uploaded. A failed command fails its step and job.

The workflow uses `contents: read`, disables persisted checkout credentials,
pins external actions to commit hashes and requests no secrets. It uses ordinary
`pull_request`, with GitHub's normal merge checkout; it has no deployment,
publication or privileged pull-request trigger.

The suite builds the frontend and checks the native serving path. It does not
build Docker images or test Compose, DVC access, cloud authentication, deployment,
production latency or model quality. For container startup and the separately
retrieved 5,000-book export, follow the [app setup](../../README.md#run-the-app)
and [integration guide](../backend-integration.md). Verify the actual loaded model
identity before calling that a real-data run.

On the November 21 implementation checkout (based on `milestone3` at
`b7f9fcee3b8d259aa173b4db4b4987f32fed45cd`), `make ci` passed locally: 124
backend tests with **99.37%** backend coverage, 108 frontend tests, the frontend
build/release checks, Ruff and the fixture HTTP system check. `actionlint` 1.7.12
also accepted the workflow. A deliberately unmet 100% coverage threshold returned
exit status 1, confirming failure propagation. These results describe local macOS
verification; the Actions run for the selected commit is the CI source of truth.
Docker's daemon was unavailable for local container verification.
