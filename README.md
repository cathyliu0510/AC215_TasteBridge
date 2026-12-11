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

TasteBridge runs on **GKE Autopilot** (`us-central1`) with the full 5,000-book model:
**http://34.28.165.5/a/?api=1**. The frontend and backend run as separate pods behind a public
load balancer, and only the frontend is exposed. Every deploy checks that the live site serves the
expected model fingerprint and 5,000 books. Merges to `main` redeploy automatically once App CI
passes. See the [deployment, scaling and rollback runbook](deploy/kubernetes/README.md), the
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

## Testing and MS4 evidence

Run `make ci` for lint, the build, and the app suite. The latest check passed **124 backend tests**, **156 frontend tests**, and an HTTP smoke test with the **52-book fixture**. A separate Chrome walkthrough used the trained 5,000-book B2 export and checked both ranking modes, the explanation links, and recovery after refresh.

[Testing guide](docs/ms4/testing.md) · [Galaxy browser checks](frontend/prototype/docs/galaxy-review-20261206.md) · [MS4 handoff](docs/ms4/submission-handoff.md)

## Project records

| Topic | Reference |
| --- | --- |
| Frontend development | [Build and test the prototype](frontend/prototype/README.md) |
| API and deployment | [API contract](src/backend/SPEC.md) · [Docker integration](docs/backend-integration.md) · [Kubernetes (GKE)](deploy/kubernetes/README.md) · [Cloud Run](deploy/cloud-run/README.md) |
| Model training | [Vertex AI and two-tower experiments](deploy/twotower/README.md) · [Hybrid experiments](docs/ms3/hybrid/README.md) |
| Course milestones | [MS1 proposal](milestones/ms1/) · [MS2 app evidence](docs/ms2/frontend-api/) · [MS3 runbook](docs/ms3/) · [MS4 evidence](docs/ms4/submission-handoff.md) |
| Earlier README | [Milestone archive](https://github.com/cathyliu0510/AC215_TasteBridge/blob/871db8b/README.md#milestone-3-archive) |
