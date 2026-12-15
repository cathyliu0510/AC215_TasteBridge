# TasteBridge

<img src="docs/brand/tastebridge-mark.svg" width="64" height="64" alt="TasteBridge book-and-bridge mark">

TasteBridge helps two readers choose a book by turning five favorites each into a shared shortlist, with a reason for each reader.

**[Live app on Kubernetes](http://34.28.165.5/a/?api=1)** · [Watch the six-minute MS5 demo](https://drive.google.com/file/d/1FuHPrje6llH0lHC9FmnXhxf6NsgqrP-W/view?usp=drivesdk) · [Run locally](#run-the-app) · [MS4 walkthrough](https://drive.google.com/file/d/1oV40dlAJ3EnOUnfmwx3ULndbGtDBgNGS/view) · [MS4 deployment and slides](docs/ms4/submission-handoff.md#presentation-and-demo)

## Quick start

### 1. How to use TasteBridge

Pick five favorites per reader and click **Find our shared reads**, or start with **Try two fantasy readers** on the trained catalogue. Open a suggestion to see both reasons. Once both readers mark it **Interested**, they can choose it together.

### 2. Taste Galaxy

On **Shortlist**, select **Explore the Galaxy map**. Blue marks Reader A’s five picks and coral marks Reader B’s. Other screens call them **Reader 1** and **Reader 2**. The gold markers numbered **1–5** show the five recommendations in rank order.

Select a marker or its title. The side panel shows the recommendation and one reference book from each reader’s shelf. **Frame these connections** brings both references into view; **Review & respond** opens the decision flow for that book.

![Taste Galaxy with Reader A’s blue picks, Reader B’s coral picks, ranked recommendations, and the two reference books for The Dragonbone Chair](frontend/prototype/docs/galaxy-5k-walkthrough.webp)

*The Dragonbone Chair* ranks first for the fantasy example under **Balance both readers**. Switch to **Highest average match** to see *Royal Assassin* take its place.

## Run the app

Install Docker with Compose, the Google Cloud CLI, and DVC with GCS support. The trained export is stored in the team’s DVC bucket.

From the repository root:

```sh
gcloud auth application-default login
dvc pull data/artifacts.dvc
make app
```

Open **http://127.0.0.1:4176/a/?api=1**. [API health](http://127.0.0.1:4176/api/health) should report 5,000 books and model `b2-als-gr-317756d1a1ad`.

For a 52-book sample run, use `docker compose -f compose.integration.yml up --build --wait`. See the [integration guide](docs/backend-integration.md) for PowerShell and alternate model paths, or the [data pipeline](docs/ms2/datapipeline/) to rebuild the export from Goodreads.

## Live deployment (Kubernetes)

TasteBridge runs on **GKE Autopilot** (`us-central1`) with the M1 two-tower model over 5,000 books:
**http://34.28.165.5/a/?api=1**. The frontend, backend and two-tower reader service run as separate
pods, and the [MCP server](src/mcp/) for AI agents runs next to them at **http://35.255.219.86/mcp**. Only the frontend and the MCP
endpoint are public. Every deploy checks that the live site serves the
expected model fingerprint and 5,000 books. Merges to `main` redeploy automatically once App CI
passes. **Two readers on separate devices** (Start together) need HTTPS and a shared database, so
they use a second copy of the app with PostgreSQL behind HTTPS, serving the same model:
**https://34-96-88-93.sslip.io/s** ([setup](deploy/kubernetes/README.md#two-device-link-https--postgresql)). See the [deployment, scaling and rollback runbook](deploy/kubernetes/README.md), the
[deploy workflow](.github/workflows/deploy-gke.yml) and the
[scaling record](docs/ms5/kubernetes/scaling-record.txt).

## How recommendations and the map work

**Ranking.** B2 is an [implicit-feedback alternating least squares (ALS) model](https://ieeexplore.ieee.org/abstract/document/4781121/) with 128-dimensional book vectors. Each reader is represented by the L2-normalized mean of their five L2-normalized book vectors. Candidates are scored by cosine similarity to each reader. **Balance both readers** (the default) ranks by the lower score; **Highest average match** ranks by their mean. The five best candidates outside both shelves form the shortlist. [Ranking code](src/backend/app/recommender.py)

**Reasons.** For each suggestion, the API cites the favorite on each shelf with the highest cosine similarity to it in the original 128 dimensions. [Explanation code](src/backend/app/explanations.py)

**Map.** At export, [UMAP](https://arxiv.org/abs/1802.03426) projects the 5,000 book vectors into two dimensions using cosine distance, 15 neighbors, `min_dist=0.1`, and seed 42. The map scales the axes separately to fit the panel, so screen distances are a rough visual cue rather than model scores. Colored lines indicate the two cited favorites; the API chooses them independently of the map. [Export code](src/evaluation/evaluation/export.py) · [Export metadata](docs/ms2/datapipeline/evidence/export-meta.json)

## Dataset

The [UCSD Goodreads Book Graph](https://cseweb.ucsd.edu/~jmcauley/datasets/goodreads.html) provides the Fantasy & Paranormal and Mystery, Thriller & Crime subsets. Preprocessing groups editions by `work_id` and deduplicates interactions. The processed snapshot `gr-317756d1a1ad` contains **5,000 works, 9,896 readers, and 499,915 interactions**.

The source data are for academic use. [Data preparation and source files](docs/ms2/datapipeline/)

## Offline evaluation

- **Evaluation:** an 80/10/10 reader split and simulated pairs; Min-Recall@10, mean NDCG@10 and long-tail coverage. Offline evaluation ranks ten books; the app displays five.
- **Results:** item-kNN remains the strongest baseline on Min-Recall@10. [Full results](docs/ms2/models/#results-on-the-test-split) distinguish held-out evaluation from the model export refit on all retained readers.
- **Text retrieval:** MiniLM description vectors and Chroma support a separate retrieval experiment.

## CI/CD and retraining

**Continuous integration.** Each push runs the workflow for the code it touches. Each workflow lints with ruff and runs the tests. All except Pipeline CI also fail if line coverage drops below 70%.

| Workflow | What it tests |
| --- | --- |
| [App CI](.github/workflows/app-ci.yml) | Backend unit and API integration tests, frontend build and tests, and an HTTP smoke test through the frontend relay. Runs on every push and every pull request to `main`. |
| [Data pipeline CI](.github/workflows/datapipeline.yml) | Ingest, preprocess and embed stages |
| [Evaluation CI](.github/workflows/evaluation.yml) | Evaluator, baselines, hybrid and the ALS export |
| [Two-tower CI](.github/workflows/twotower.yml) | The M1 two-tower model and its pipeline steps |
| [MCP CI](.github/workflows/mcp.yml) | The [MCP server](src/mcp/) for AI agents |
| [Pipeline CI](.github/workflows/pipeline-ci.yml) | The Vertex AI pipeline and its quality gate |

Run `make ci` to repeat the app checks locally. [Coverage per package and untested functions](docs/ms5/test-coverage.md)

**Continuous deployment.** When App CI passes on a push to `main`, [Deploy to GKE](.github/workflows/deploy-gke.yml) builds the images, rolls them out and checks that the live site serves the expected model and 5,000 books. Pull requests never deploy. See [Live deployment](#live-deployment-kubernetes).

**Retraining.** [Retrain on Vertex AI](.github/workflows/retrain.yml) runs when `deploy/twotower/pipeline.py` changes on `main`, or when started by hand. That file pins the training image, the data snapshot and the release bar. The pipeline runs:

`check_data → train → evaluate → gate → publish`

A model is published to `gs://tastebridge-twotower/models/` only if its least-misery Min-Recall@10 on the test split is at least **0.042**. That bar is the strongest baseline's score. [Validation metric, threshold and results](docs/ms5/model-validation.md)

## Known issues and limitations

- **Simulated evaluation.** Offline scores come from simulated pairs of held-out Goodreads readers, not from real pairs choosing a book together. No user study has been run, and the same test split is reused for each gated run.
- **One model in production at a time.** The app serves the M1 two-tower model, which passed the 0.042 bar at 0.047 (B2 ALS scores 0.024). The deployed path reproduces its offline TEST scores exactly ([acceptance check](docs/ms5/twotower/acceptance-gke.json)). There is no A/B test between models.
- **A published model goes live only through a reviewed pull request.** When a retraining run publishes, [Retrain on Vertex AI](.github/workflows/retrain.yml) opens a pull request that changes the pinned model in [`model.env`](deploy/kubernetes/model.env). Merging it redeploys; reverting it rolls back. GitHub runs no checks on these bot pull requests until someone closes and reopens them.
- **Retraining needs one manual step.** A code or data change starts a retraining run only after someone rebuilds the training image or uploads the new snapshot, then updates its digest or path in `pipeline.py`.
- **Fixed catalogue.** Readers can only pick from 5,000 fantasy and mystery works in a 2017 Goodreads snapshot. New books need a new snapshot and retraining. The data is for academic use only. A full local run needs access to the team's DVC bucket; the 52-book sample needs none.
- **Two readers only.** There are no accounts, and groups of three or more are not supported.
- **Votes are not stored durably.** Feedback goes to the cloud logs, not a database, and is not used for training.
- **Deployment limits:**
  - The public app is plain HTTP on the load balancer's IP, with no domain or TLS.
  - Autoscaling allows 1–3 pods per service, based on CPU.
  - No load test measured latency under traffic.
  - The deployed MCP endpoint is plain HTTP and has no authentication (its tools are read-only).

## Project records

| Topic | Reference |
| --- | --- |
| Frontend development | [Build and test the prototype](frontend/prototype/README.md) |
| API and deployment | [API contract](src/backend/SPEC.md) · [Docker integration](docs/backend-integration.md) · [Kubernetes (GKE)](deploy/kubernetes/README.md) · [Cloud Run](deploy/cloud-run/README.md) |
| Model training | [Vertex AI and two-tower experiments](deploy/twotower/README.md) · [Hybrid experiments](docs/ms3/hybrid/README.md) |
| Course milestones | [MS1 proposal](milestones/ms1/) · [MS2 app evidence](docs/ms2/frontend-api/) · [MS3 runbook](docs/ms3/) · [MS4 evidence](docs/ms4/submission-handoff.md) |
| Earlier README | [Milestone archive](https://github.com/cathyliu0510/AC215_TasteBridge/blob/871db8b/README.md#milestone-3-archive) |

### Read together from separate devices

Choose **Start together** to invite a friend, pick favorites independently, then return to the same shortlist. The [remote-reader guide](docs/remote-readers.md) covers previews, verification, and the Kubernetes setup. **Use one device** keeps the take-turns desk.
