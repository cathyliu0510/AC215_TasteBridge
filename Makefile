# TasteBridge one-command entry points. Run from the repo root.
#
#   make pipeline   full data:  ingest -> preprocess -> embed -> evaluation
#   make sample     fast demo:  same, first SAMPLE_LINES lines of each interaction file
#   make data       ingest + preprocess only (no 3 GB embed image)
#   make demo       fully offline: invented Goodreads-shaped data -> preprocess -> evaluation
#   make evaluate   evaluation (B0, B1, B2, ALS fold-in, M1 hybrid) on whatever is in data/processed
#   make tune-hybrid  M1 hybrid: choose its settings on the tune split, then one test-split evaluation
#   make train      train B2 ALS on data/processed and export data/artifacts/current
#   make serve      backend API serving the trained model (http://localhost:9000/docs)
#   make app        frontend + backend with the trained model (http://localhost:4176)
#   make test       unit tests of the pipeline stages (needs uv)
#   make dvc-push   version data/ with DVC and upload it to gs://tastebridge-dvc

SAMPLE_LINES ?= 200000
# folder under data/ that evaluation reads
EVAL_DATA ?= processed
RUN_ID ?= $(shell date +%Y%m%d-%H%M%S)
COMPOSE = docker compose --profile pipeline
GIT_COMMIT := $(shell git rev-parse HEAD 2>/dev/null)
export GIT_COMMIT
# Windows Git Bash / MSYS2 make: stop the shell rewriting container paths such as
# /artifacts/current into C:/Program Files/Git/artifacts/current. No effect elsewhere.
export MSYS_NO_PATHCONV := 1
export MSYS2_ARG_CONV_EXCL := *

.PHONY: pipeline sample data demo evaluate tune-hybrid train serve app test dvc-push clean-processed ci ci-lint ci-backend ci-frontend ci-kubernetes ci-smoke

# The compose service `pipeline` waits for embed and train (which wait for preprocess,
# which waits for ingest), then evaluates; see docker-compose.yml.
pipeline:
	mkdir -p src/evaluation/results data/artifacts
	$(COMPOSE) build
	INGEST_SAMPLE_LINES=0 RUN_ID=$(RUN_ID) $(COMPOSE) run --rm pipeline

sample:
	mkdir -p src/evaluation/results data/artifacts
	$(COMPOSE) build
	INGEST_SAMPLE_LINES=$(SAMPLE_LINES) RUN_ID=$(RUN_ID) $(COMPOSE) run --rm pipeline

data:
	INGEST_SAMPLE_LINES=$${INGEST_SAMPLE_LINES:-$(SAMPLE_LINES)} $(COMPOSE) run --rm --build preprocess

# Demo data lives in data/synthetic/ so it can never overwrite real downloads in data/raw.
demo:
	$(COMPOSE) build preprocess
	$(COMPOSE) run --rm --no-deps preprocess python synthetic_raw.py --out /data/synthetic/raw --works 600 --users 3000
	$(COMPOSE) run --rm --no-deps -e RAW_DIR=/data/synthetic/raw -e PROCESSED_DIR=/data/synthetic/processed preprocess
	$(MAKE) evaluate EVAL_DATA=synthetic/processed RUN_ID=synthetic-$(RUN_ID)

evaluate:
	mkdir -p src/evaluation/results
	EVAL_DATA=$(EVAL_DATA) docker compose --profile evaluation run --rm --build evaluation \
		--interactions /app/processed/interactions.parquet \
		--books /app/processed/books.parquet \
		--out /app/results --favorite-counts 1,2,3,4,5 --run-id $(RUN_ID) \
		$(if $(HYBRID_PARAMS),--hybrid-params $(HYBRID_PARAMS))

# M1 hybrid (src/evaluation/evaluation/hybrid.py). Writes results/hybrid-<RUN_ID>-tune/best.json,
# then the standard results folder results/hybrid-<RUN_ID>-test/. Reuse the chosen settings later with
#   make evaluate HYBRID_PARAMS=/app/results/hybrid-<RUN_ID>-tune/best.json
tune-hybrid:
	mkdir -p src/evaluation/results
	EVAL_DATA=$(EVAL_DATA) docker compose --profile evaluation run --rm --build --entrypoint python evaluation \
		-m evaluation.tune_hybrid \
		--interactions /app/processed/interactions.parquet \
		--books /app/processed/books.parquet \
		--out /app/results --run-id hybrid-$(RUN_ID)

train:
	mkdir -p data/artifacts
	$(COMPOSE) run --rm --no-deps --build train

serve:
	ARTIFACT_DIR=/artifacts/current docker compose up --build backend

app:
	ARTIFACT_DIR=/artifacts/current docker compose -f compose.integration.yml up --build

test:
	cd src/datapipeline/ingest && uv run pytest -q
	cd src/datapipeline/preprocess && uv run pytest -q
	cd src/evaluation && uv run pytest -q

# MS4 app checks: fixture only, no training, cloud access, or Docker required.
# Node 24, Python 3.12, uv and kubectl/Kustomize must be available. See docs/ms4/testing.md.
ci:
	$(MAKE) ci-lint
	$(MAKE) ci-backend
	$(MAKE) ci-frontend
	$(MAKE) ci-kubernetes
	$(MAKE) ci-smoke

ci-lint:
	uv tool run --from ruff==0.14.5 ruff check src/backend/app src/backend/tests tools/ci_smoke.py tools/kubernetes_sandbox.py deploy/kubernetes/render.py deploy/kubernetes/verify.py deploy/kubernetes/check_schemas.py tools/tests/test_kubernetes_deployment.py

ci-backend:
	mkdir -p .integration-runtime/ci
	uv sync --frozen --project src/backend
	cd src/backend && uv run --frozen pytest -q --cov=app --cov-report=term-missing \
		--cov-report=xml:../../.integration-runtime/ci/coverage.xml \
		--junitxml=../../.integration-runtime/ci/backend-junit.xml

ci-frontend:
	cd frontend/prototype && node scripts/build-prototype.mjs
	cd frontend/prototype && node scripts/verify-release.mjs
	cd frontend/prototype && node --test tools/verify-*.mjs

# Offline renderer and preflight tests; never contacts a cluster or cloud service.
ci-kubernetes:
	uv run --frozen --project src/backend pytest -q tools/tests/test_kubernetes_deployment.py

# Run after ci-backend and ci-frontend (or use make ci for the complete sequence).
ci-smoke:
	uv run --frozen --project src/backend python -m tools.ci_smoke

dvc-push:
	dvc add data/raw data/processed
	@if [ -d data/embeddings ]; then dvc add data/embeddings; fi
	@if [ -d data/artifacts ]; then dvc add data/artifacts; fi
	dvc push
	@echo "Now commit the .dvc pointer files:  git add data/*.dvc && git commit"

clean-processed:
	rm -rf data/processed data/processed.tmp data/processed.old
