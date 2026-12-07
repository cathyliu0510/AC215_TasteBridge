# TasteBridge

A book recommender for two readers. Each picks five favorites; TasteBridge suggests five shared reads with a reason for each person.

[MS4 walkthrough](https://drive.google.com/file/d/1oV40dlAJ3EnOUnfmwx3ULndbGtDBgNGS/view) · [MS2 slides](https://docs.google.com/presentation/d/1JUz5bPlGqBAYeBMOLzO22sUbZ3DdYllxlPU6gF_tK54/edit) · [MS1 proposal](milestones/ms1/) · [Standalone frontend prototype](https://tastebridge-prototype.landenini.chatgpt.site/)

## Quick start

### 1. How to use TasteBridge

Choose **five favorites per reader**, then select **Find our shared reads**. To skip setup on the trained catalogue, choose **Try two fantasy readers** on the home screen. On **Shortlist**, open a suggestion to read why it fits each reader. Each reader can respond separately, and when both are interested, they can confirm a shared choice.

### 2. Taste Galaxy

On **Shortlist**, select **Explore the Galaxy map**. Blue marks Reader A’s five picks and coral marks Reader B’s. Other screens call them **Reader 1** and **Reader 2**. The gold markers numbered **1–5** show the five recommendations in rank order.

Select a marker or its title. The side panel shows the recommendation and one reference book from each reader’s shelf. **Frame these connections** brings both references into view; **Review & respond** opens the decision flow for that book.

![Taste Galaxy with Reader A’s blue picks, Reader B’s coral picks, ranked recommendations, and the two reference books for The Dragonbone Chair](frontend/prototype/docs/galaxy-5k-walkthrough.webp)

For an example, put *The Hobbit*, *A Wizard of Earthsea*, *The Tombs of Atuan*, *The Last Unicorn*, and *Jonathan Strange & Mr Norrell* on A’s shelf. Put *A Game of Thrones*, *The Way of Kings*, *Assassin’s Apprentice*, *Ship of Magic*, and *The Name of the Wind* on B’s. With **Balance both readers**, the 5,000-book export ranks *The Dragonbone Chair* first and links it to *The Tombs of Atuan* and *Ship of Magic*. **Highest average match** puts *Royal Assassin* first for the same pair.

| Where | What to expect |
| --- | --- |
| [Run from this repository](#run-the-app) | The current Reading Desk. Use the trained B2 export for the 5,000-book catalogue. |
| [Kubernetes demo](http://34.28.165.5/a/?api=1) | Public 5,000-book demo. The public link still serves the previous frontend; use the local run for this Galaxy revision. After rollout, confirm **Explore the Galaxy map** appears on Shortlist, then check the blue, coral and 1–5 legend. |
| [Standalone prototype](https://tastebridge-prototype.landenini.chatgpt.site/) | A separate static sample with 23 books, not the trained recommender. |

## Run the app

Requires Docker with Compose. `make` is optional: every target has a plain `docker compose` equivalent (below, and in the [pipeline guide](docs/ms2/datapipeline/#run-it-from-the-repo-root)), so Windows PowerShell works without it. To use the existing trained export, also install DVC with GCS support and the Google Cloud CLI; your Google account needs read access to the team's DVC bucket. Without bucket access, build everything from the public Goodreads files with the pipeline command below.

From the repository root:

```sh
gcloud auth application-default login
dvc pull data/artifacts.dvc
make app
```

Windows PowerShell, without `make`: replace the last line with `$env:ARTIFACT_DIR="/artifacts/current"; docker compose -f compose.integration.yml up --build`.

This downloads the model artifacts, not the raw dataset, then starts **both frontend and backend**. Open **http://127.0.0.1:4176/a/?api=1**. Check [API health](http://127.0.0.1:4176/api/health) for 5,000 books, model `b2-als-gr-317756d1a1ad` and data version `gr-317756d1a1ad`.

To build the artifacts yourself, one command runs ingest → preprocess → embed + train/export → evaluation, each stage in its own container:

```sh
docker compose --profile pipeline build
docker compose --profile pipeline run --rm pipeline     # or: make pipeline
```

For a quicker run on the first 200,000 lines of each interaction file, set `INGEST_SAMPLE_LINES=200000` first (`make sample`; in PowerShell `$env:INGEST_SAMPLE_LINES=200000`). See the [pipeline guide](docs/ms2/datapipeline/) for inputs, dependencies and run scope.

For the bundled 52-book toy catalogue, use `docker compose -f compose.integration.yml up --build --wait`. Plain `docker compose up --build` starts only the backend. The [integration guide](docs/backend-integration.md) covers alternate artifact locations, shutdown and UI checks.

## How recommendations and the map work

**Representation.** B2 is an [implicit-feedback alternating least squares](https://ieeexplore.ieee.org/abstract/document/4781121/) model trained on Goodreads interactions. It learns a 128-dimensional vector for each work. The app L2-normalizes the book vectors, then averages and normalizes the five picks on each reader’s shelf to obtain a reader vector.

**Ranking.** For each candidate, the API computes cosine similarity to the two reader vectors. **Balance both readers** ranks by the lower of those two scores, so one very strong match cannot compensate for a weak one. **Highest average match** ranks by their mean. The API excludes books already on either shelf and returns the five highest-ranked candidates. For each suggestion, the explanation identifies the single favorite on each shelf with highest cosine similarity to that suggestion in the original 128-dimensional space. [Ranking code](src/backend/app/recommender.py) · [Explanation code](src/backend/app/explanations.py)

**Projection.** [UMAP](https://arxiv.org/abs/1802.03426) projects the same learned book factors to 2D at export time using cosine distance, `n_neighbors=15`, `min_dist=0.1`, and seed 42. The released 5,000-book export uses UMAP; the exporter uses PCA as a fallback if UMAP cannot run. Nearby points give a rough visual cue. The interface scales the two axes to fit the panel, so screen distances are not a similarity measure. Blue and coral lines trace the two favorites named by the API. They need not be the nearest dots on the screen: the API chose them using the 128-dimensional vectors. Short leaders connect displaced rank badges to their projected points. The projection does not determine ranks or explanations. [Export code](src/evaluation/evaluation/export.py) · [Export metadata](docs/ms2/datapipeline/evidence/export-meta.json)

## Dataset

[UCSD Goodreads Book Graph](https://cseweb.ucsd.edu/~jmcauley/datasets/goodreads.html), collected from public shelves in late 2017. Academic use only; do not redistribute dataset files or use them commercially.

| Subset | Books | Interactions | Downloads |
| --- | ---: | ---: | --- |
| Fantasy & Paranormal | 258,585 | 55,397,550 | [Metadata](https://mcauleylab.ucsd.edu/public_datasets/gdrive/goodreads/byGenre/goodreads_books_fantasy_paranormal.json.gz) · [Interactions](https://mcauleylab.ucsd.edu/public_datasets/gdrive/goodreads/byGenre/goodreads_interactions_fantasy_paranormal.json.gz) |
| Mystery, Thriller & Crime | 219,235 | 24,799,896 | [Metadata](https://mcauleylab.ucsd.edu/public_datasets/gdrive/goodreads/byGenre/goodreads_books_mystery_thriller_crime.json.gz) · [Interactions](https://mcauleylab.ucsd.edu/public_datasets/gdrive/goodreads/byGenre/goodreads_interactions_mystery_thriller_crime.json.gz) |

These are gzip-compressed JSON files. Counts are before filtering; the genres overlap.

The processed snapshot **`gr-317756d1a1ad`** contains **5,000 works, 9,896 readers and 499,915 interactions**. Preprocessing groups editions by `work_id`, deduplicates interactions and keeps the most-liked works within the MVP cap. Raw and processed data, text embeddings and model exports are tracked with DVC; GitHub stores pointers and evidence, not the Goodreads files.

## Offline evaluation

- **Evaluation:** an 80/10/10 reader split and simulated pairs; Min-Recall@10, mean NDCG@10 and long-tail coverage. Offline evaluation ranks ten books; the app displays five.
- **Results:** item-kNN remains the strongest baseline on Min-Recall@10. [Full results](docs/ms2/models/#results-on-the-test-split) distinguish held-out evaluation from the model export refit on all retained readers.
- **Text retrieval:** MiniLM description vectors and Chroma support a separate retrieval experiment.

## Testing and MS4 evidence

Run `make ci-frontend` to rebuild the app and run the frontend suite. The latest Galaxy review passed all 156 tests. The browser check used the trained 5,000-book B2 API and covered both ranking modes, the map and its explanation links, and restoring a shared choice after refresh. [Galaxy verification](frontend/prototype/docs/galaxy-review-20261206.md)

[Application design and diagrams](docs/ms4/application-design.md) ·
[Submission handoff and evidence checklist](docs/ms4/submission-handoff.md) ·
[MS4 interface review](docs/ms4/).

Run `make ci` for the frontend build, Ruff lint, backend/API tests with a 50%
coverage gate, frontend tests and an HTTP system check through the actual app
relay. The automatic [App CI workflow](.github/workflows/app-ci.yml) and
[testing guide](docs/ms4/testing.md) use the committed **52-book toy fixture**;
they do not retrieve or verify the 5,000-book trained export. A separate native
API/relay and Chrome journey verified the locked 5,000-book B2 export; see the
handoff for its exact source and model identity. YiTong also verified real-export
Compose startup on a fresh clone of `7f0cc45`. Follow the [mount-point setup](docs/ms4/submission-handoff.md#existing-real-b2-export-without-retraining) before starting the override.

## Frontend source

Editable A/B source, standalone HTML and [build/run instructions](frontend/prototype/README.md#build-and-run) are in [frontend/prototype](frontend/prototype/).

Local setup now includes a prerequisite check, consistent launcher validation and explicit Docker host configuration. Reading Desk keeps the active reader's shelf visible and brings search into view when editing on a phone. [M3 readiness and local verification](docs/ms3/local-readiness.md) separates these changes from the cloud training and deployment evidence still to be verified.

The [Taste Galaxy review](frontend/prototype/docs/galaxy-review-20261206.md) records the release build, browser checks, and how to compare API coordinates and explanation links with the rendered map. The earlier [Book connections UX review](docs/ms3/connections-ux-20261104.md) documents the preceding design. The [design review](docs/ms3/design-review-20261104.md) records the daylight visual system, and the [earlier UI review](docs/ms3/ux-refinement-20261104.md) records the initial selection and map behavior changes.

## Milestone 3 archive

[Current requirements and evidence](docs/ms3/) · [Jenny's deployment and evidence checklist](docs/ms3/jenny-serving-handoff-20261111.md) · [Existing-model reproduction](docs/ms3/reproduce.md) · [API contract](src/backend/SPEC.md) · [Deploy and redeploy](deploy/cloud-run/README.md).

**November 11, 2026 staging record.** [TasteBridge staging](https://tastebridge-staging-fbii3egyuq-uc.a.run.app) serves the locked 5,000-book B2 ALS export at revision `tastebridge-staging-00002-vzn`. [Live API, prediction screenshots and cloud logs](docs/ms3/evidence/deployed-serving-20261111/). Authentication is preserved; the teaching-staff account's own access still needs confirmation. Team training, the Vertex AI pipeline and the kNN + ALS hybrid are merged into `milestone3` (PRs #13, #14 and #15).

### Changes since MS2

- Added a tested frontend API adapter, stale-response protection, same-tab recovery and fingerprint checks so saved responses cannot silently attach to a different model.
- Added startup validation and exact four-file model identity, plus a catalogue search index that preserves the backend's result order and scoring.
- Added Cloud Run frontend/backend packaging, startup probes, access-preserving publication, artifact checks and rollback records. Fresh local container and live cloud smoke passed with the existing 5,000-book ALS export. [Deployment verification](docs/ms3/evidence/deployed-serving-20261111/deployment-summary.json).
- Added M1 two-tower training on Vertex AI (T4 GPU) with W&B experiment tracking ([PR #13](https://github.com/cathyliu0510/AC215_TasteBridge/pull/13), [training record](deploy/twotower/README.md#reproduce-a-training-run)).
- Added a shared Vertex AI pipeline (check data → train → evaluate → gate → publish) with an M1 branch and an ALS branch ([PR #13](https://github.com/cathyliu0510/AC215_TasteBridge/pull/13), [PR #14](https://github.com/cathyliu0510/AC215_TasteBridge/pull/14), [pipeline runs](deploy/twotower/README.md#completed-runs-evidence)). M1 passed the 0.042 least-misery gate and was published as a candidate; ALS scored 0.0236 and publication was intentionally skipped.
- Added an item-kNN + ALS hybrid with ALS fold-in, tuned on the tune split and evaluated offline ([PR #15](https://github.com/cathyliu0510/AC215_TasteBridge/pull/15), [hybrid notes](docs/ms3/hybrid/README.md)).
- The user-facing demo described here serves B2 ALS. The two-tower and hybrid results cited above are separate experiments.

### Runbook entry points

- Training and experiment tracking: [reproduce a Vertex AI training run with W&B](deploy/twotower/README.md#reproduce-a-training-run).
- Automated workflow: [run the Vertex AI pipeline](deploy/twotower/README.md#run-it) ([`pipeline.py`](deploy/twotower/pipeline.py); ALS step in [`pipeline_train.py`](src/evaluation/evaluation/pipeline_train.py)). Completed runs are recorded, so there is no need to start a new paid run.
- Hybrid model: [tune and evaluate with `make tune-hybrid`](docs/ms3/hybrid/README.md#run-it).
- Deployment: [build, local smoke, publish and rollback](deploy/cloud-run/README.md). The final deployed revision, immutable images and exact serving-model identity are recorded in the live evidence bundle. Authentication is required.
- API access and monitoring: [actual routed endpoints, authenticated browser access, curl capture and revision-linked logs](docs/ms3/jenny-serving-handoff-20261111.md). The deployed prediction, exact model identity and revision-linked logs are recorded in the live evidence bundle.

The [12-slide deck](docs/ms3/presentation/TasteBridge-MS3-review.pptx) is a November 5 historical review draft. Use [Jenny's updated speaking notes](docs/ms3/jenny-presentation-notes-20261111.md) and refresh team training/deployment claims before presenting. The standalone prototype is separate from the trained app.

The course asked teams to use the `milestone3` branch and submit its **full commit hash on Canvas by November 12, 10 PM ET**. The TF presentation was scheduled for November 16.

## Milestone 2 archive

The MS2 integration used the trained B2 export with Reading Desk and FastAPI in local Docker.

| Deliverable | Evidence |
| --- | --- |
| Data ingestion, preprocessing and versioning | [Pipeline instructions](docs/ms2/datapipeline/) · [real-data manifests and sample input/output](docs/ms2/datapipeline/evidence/) · [DVC pointers](data/) |
| B0 popularity, B1 item-kNN and B2 implicit ALS | [Models and results](docs/ms2/models/) · [tuning/test logs](docs/ms2/models/runs/) |
| Description embeddings and retrieval | [MiniLM/Chroma evidence and query examples](docs/ms2/embed/) |
| Frontend + real-model API | [Docker integration, screenshots and input/output](docs/ms2/frontend-api/real-model-20261018/) · [running containers](docs/ms2/running-containers.png) |

The saved evidence covers each real-data stage, a synthetic preprocessing/evaluation demo, and a [one-command end-to-end run on the full data](docs/ms2/datapipeline/evidence/e2e-full-windows.log) (ingest → preprocess → embed + train → evaluation, `data_version gr-317756d1a1ad`, exit code 0).

## MS2 submission archive

The [official MS2 requirements](https://harvard-iacs.github.io/2026-AC215/milestone2/) specify the `milestone2` branch and its **full commit hash on Canvas by October 20, 10pm ET**. The final deck is the [shortened presentation](https://docs.google.com/presentation/d/1JUz5bPlGqBAYeBMOLzO22sUbZ3DdYllxlPU6gF_tK54/edit), with 16 main slides and five backup slides.
