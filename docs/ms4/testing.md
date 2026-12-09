# MS4 application CI and testing

[App CI](../../.github/workflows/app-ci.yml) builds the frontend, lints the backend, and tests the app on the 52-book fixture. It runs on branch pushes and pull requests to `main`, `milestone3`, and `milestone4`. The backend coverage gate is **50%** for [MS4](https://harvard-iacs.github.io/2026-AC215/milestone4/).

## Reproduce from a fresh checkout

Install Node **24.3.0**, Python **3.12** and uv **0.12.10**, then run from the
repository root:

```sh
make ci
```

The first run downloads the locked Python dependencies and Ruff. The frontend uses Node’s built-in test runner. On Windows, run the Make targets in WSL or another POSIX shell.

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

The HTTP check covers search, model identity, both rankings, reader-specific reasons, and a feedback write to a temporary file. For the 5,000-book browser flow, follow the [Galaxy checklist](../../frontend/prototype/docs/galaxy-review-20261206.md#browser-checklist).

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

## Reports

Coverage XML and JUnit results go to `.integration-runtime/ci/`. Actions keeps them in `backend-coverage-and-tests` for seven days. See [App CI runs](https://github.com/cathyliu0510/AC215_TasteBridge/actions/workflows/app-ci.yml) for a specific commit, or the [integration guide](../backend-integration.md) for Docker and the trained export.
