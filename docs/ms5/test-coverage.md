# MS5 test coverage

MS5 requires unit tests in every container, integration tests on the exposed API for every
pull request, and **at least 70% line coverage** for API and backend code, with a list of the
functions and modules that lack tests. This page records the gates and what is still untested.

Measured on `main` at `24e076f` (December 6, 2026), source files only (tests excluded). The MCP and
pipeline rows were measured on `main` at `6f08413` (December 12, 2026). The embed and two-tower
figures come from their CI runs.

## Gates in CI

Every workflow below fails the run if coverage drops under 70%, except Pipeline CI, which runs its
tests without a coverage gate.

| Container / package | Workflow | Tests | Line coverage | Gate |
| --- | --- | --- | --- | --- |
| Backend API (`src/backend`) | [App CI](../../.github/workflows/app-ci.yml) | 124 unit + API integration (FastAPI TestClient), plus the HTTP smoke test through the frontend relay | **99%** | 70% (`fail_under` in `pyproject.toml`) |
| Evaluation, B0–B2, hybrid, ALS export (`src/evaluation`) | [Evaluation CI](../../.github/workflows/evaluation.yml) | 92 | **96%** | 70% |
| Ingest (`src/datapipeline/ingest`) | [Data pipeline CI](../../.github/workflows/datapipeline.yml) | 7 | **94%** | 70% |
| Preprocess (`src/datapipeline/preprocess`) | Data pipeline CI | 122 | **93%** | 70% |
| Embed (`src/datapipeline/embed`) | Data pipeline CI | 60 test functions (the one real-model test is marked `slow` and skipped in CI) | **93%** | 70% |
| Two-tower M1 (`src/models/twotower`) | [Two-tower CI](../../.github/workflows/twotower.yml) | unit, integration and CLI | **92%** | 70% |
| MCP server (`src/mcp`) | [MCP CI](../../.github/workflows/mcp.yml) | 34 unit and in-memory MCP client tests against a fake API | **100%** | 70% |
| Vertex AI pipeline and quality gate (`deploy/twotower`) | [Pipeline CI](../../.github/workflows/pipeline-ci.yml) | 19 compile-time tests, including the 0.042 gate (`test_gate_compares_least_misery_with_the_threshold`) | **96%** (`pipeline.py`, measured locally) | none: tests must pass, but no coverage is collected |

App CI runs on every push and on pull requests to `main`, so the API integration tests run on
every PR. The gates were 50% in MS4 and were raised to 70% for MS5.

Reproduce a row locally from the package folder, for example:

```bash
cd src/datapipeline/preprocess
uv run pytest --cov=preprocess --cov=quality --cov=synthetic_raw --cov-report=term-missing --cov-fail-under=70
```

## What lacks tests

Uncovered lines grouped by function. Line counts in brackets.

| Module | Coverage | Missed | Untested functions |
| --- | --- | --- | --- |
| `src/backend/app/artifacts.py` | 97% | 3 | `_load_matrix` (2), `_read_artifact` (1): rare artifact-read error branches |
| `src/evaluation/evaluation/export.py` | 87% | 14 | `map_coordinates` (7): the PCA fallback used when UMAP is missing; `check_artifacts` (5): some artifact-validation failures (duplicate IDs, over-long IDs, non-finite or all-zero vectors); `main` (1) |
| `src/evaluation/evaluation/synthetic.py` | 84% | 9 | `main` (8): command-line entry point for the synthetic data generator |
| `src/evaluation/evaluation/run.py` | 96% | 8 | `git_commit` (3): fallback when git is unavailable; `parse_args`, `summarise`, `run`, `main` (1 each) |
| `src/evaluation/evaluation/tune_hybrid.py` | 98% | 4 | `tune` (2), `main` (1) |
| Other evaluation modules (`als`, `data`, `hybrid`, `metrics`, `models`, `pairs`, `pipeline_train`, `split`) | 96–99% | 1–2 each | single guard branches (empty inputs, degenerate cases) |
| `src/datapipeline/ingest/ingest.py` | 94% | 6 | `_previous_entry` (2): unreadable earlier manifest; `main` (3): error exits for bad settings or a failed download |
| `src/datapipeline/preprocess/preprocess.py` | 93% | 18 | `code_version` (6): hash fallback when git is unavailable (as in containers without `.git`); `_primary_author` (5): malformed author lists; `iter_jsonl_gz` (4): counting and logging unreadable lines; `run`, `main` (1 each) |
| `src/datapipeline/preprocess/quality.py` | 95% | 6 | `_parse_count` (3), `_is_missing` (2), `_parse_list_string` (1): unusual raw value formats |
| `src/datapipeline/preprocess/synthetic_raw.py` | 89% | 8 | the `if __name__ == "__main__"` block of this test-data helper |
| `deploy/twotower/pipeline.py` | 96% | 4 | `main` (4): the `--run` branch that submits the pipeline to Vertex AI. It needs Google credentials, so it runs in the [Retrain workflow](../../.github/workflows/retrain.yml) rather than in unit tests. |

Most remaining gaps are command-line entry points (`main`) and defensive fallbacks for
malformed inputs or a missing tool (git, UMAP). The pipeline steps themselves are covered.

## Not under the 70% requirement

- **Frontend** (`frontend/prototype`): build, release validation and `tools/verify-*.mjs` tests
  run in App CI. No line-coverage figure is collected; MS5 encourages but does not require one.
- **Deployment scripts** (`deploy/cloud-run`, `deploy/twotower`, `deploy/vertex-ms3`): the
  pipeline definition and offline verifiers have their own tests, but scripts that call GCP
  (image publish, Cloud Run deploy, Vertex job submission) are checked by running them against
  the project, not by unit tests.
