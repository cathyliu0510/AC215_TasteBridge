# Kubernetes deployment (MS5)

TasteBridge runs on a **GKE Autopilot** cluster in `tastebridge-511403` / `us-central1`.
It is the same two-container app as the local Compose setup:

```text
Internet ──► LoadBalancer :80 ──► frontend pods (Node, :8080) ──/api/*──► backend Service :9000
                                                                       └─► backend pods (FastAPI + locked
                                                                           5,000-book B2 ALS model)
```

- **frontend** is the only public entry point. It serves the app and relays an allow-list
  of `/api/*` calls to the internal `backend` Service.
- **backend** is internal (`ClusterIP`). Its image is the current backend code plus the locked
  model export (fingerprint `cb4457b668e3…`), copied from the verified MS3 release image by
  [`Dockerfile.backend`](Dockerfile.backend), so neither pods nor CI need bucket access. The backend validates the
  four model files at startup; a startup probe holds traffic until `/health` answers.
- Both images are pinned **by digest**, so a pod always runs exactly the image that was built
  and checked. Feedback votes go to stdout, which GKE sends to Cloud Logging.
- Each Deployment has a HorizontalPodAutoscaler (1–3 pods at 70% CPU).
- **reader** (two-tower models only) is internal too. See [The two-tower reader service](#the-two-tower-reader-service).

| File | Purpose |
| --- | --- |
| [`manifests/`](manifests/) | Namespace, Deployments, Services and autoscalers (Kustomize) |
| [`deploy.sh`](deploy.sh) | Create the cluster; build + push both images, deploy, verify; show status |
| [`Dockerfile.backend`](Dockerfile.backend) | Backend code + locked model files from the verified release image |
| [`Dockerfile.reader`](Dockerfile.reader) | Two-tower reader service (CPU PyTorch) + the reader files of the same model image |
| [`manifests/reader.yaml`](manifests/reader.yaml) | Reader Deployment, internal Service and autoscaler; applied only for a two-tower model |
| [`model.env`](model.env) | The served model: image digest, version, kind, expected fingerprint and book count |
| [`admin-setup.sh`](admin-setup.sh) | One-time owner setup: APIs, operator access, keyless GitHub deploy identity |

## Prerequisites

- Google Cloud CLI with `kubectl` and `gke-gcloud-auth-plugin`
  (`gcloud components install kubectl gke-gcloud-auth-plugin`), signed in with
  `gcloud auth login`, project set with `gcloud config set project tastebridge-511403`.
- Docker with buildx that can build `linux/amd64` (Docker Desktop or Colima).
- Access: a project owner runs `bash deploy/kubernetes/admin-setup.sh YOUR_GOOGLE_EMAIL` once.

## Deploy

From the repository root:

```sh
deploy/kubernetes/deploy.sh cluster   # once; ~5-10 minutes
deploy/kubernetes/deploy.sh deploy    # build + push both images, apply, wait, verify, print the URL
deploy/kubernetes/deploy.sh status    # pods, autoscalers, services and the public URL
deploy/kubernetes/deploy.sh verify    # re-check the live app
```

`deploy` fails unless the public app, through the frontend relay, reports the expected model
fingerprint and 5,000 books and returns five new books for a real two-reader request. It then
prints the public URL, for example `http://<EXTERNAL-IP>/a/?api=1`.

## Deploy on merge (CI/CD)

[`.github/workflows/deploy-gke.yml`](../../.github/workflows/deploy-gke.yml) runs
`deploy.sh deploy` whenever **App CI passes on a push to `main`** (it can also be started by hand
from the Actions tab). Pull requests never deploy. GitHub signs in to Google without a stored key:
its OIDC token is exchanged through Workload Identity Federation for the `github-deployer`
service account, and the trust is limited to this repository's `main` branch. That account can
only push to the `tastebridge-app` registry and update workloads in the cluster
(`roles/container.developer`). The project owner sets this up once with `admin-setup.sh`.

## Changing the served model

`deploy.sh` reads the served model from [`model.env`](model.env) and checks after every rollout that
the live `/api/health` reports its `EXPECTED_FINGERPRINT` and `EXPECTED_BOOKS`. Change the model only
through a pull request that edits this file. After a retraining run passes the gate,
[`retrain.yml`](../../.github/workflows/retrain.yml) opens that pull request itself (see the
[pipeline README](../twotower/README.md#automatic-retraining-ms5)); merging it redeploys, and reverting
it rolls the model back. A model with `MODEL_KIND=twotower` also deploys the reader service (below).

## The two-tower reader service

The two-tower model scores a reader through a small neural network (the reader tower) that needs
PyTorch. The backend does not load PyTorch; it asks the reader service
([`serve.py`](../../src/models/twotower/twotower/serve.py)) for the reader's interest vectors and
scores the books itself.

```text
backend pods ──POST /taste──► reader Service :9100 ──► reader pods (CPU PyTorch + reader tower)
```

`deploy.sh` adds it only when `model.env` says `MODEL_KIND=twotower`:

- It builds the reader image from [`src/models/twotower/Dockerfile`](../../src/models/twotower/Dockerfile)
  with `TORCH=cpu`, then copies in `/artifacts/reader` from the **same** `MODEL_IMAGE` as the backend's
  `/artifacts/current` ([`Dockerfile.reader`](Dockerfile.reader)). Both halves therefore come from one
  training run. The backend also refuses a reader whose `model_version` differs from its own.
- It adds [`manifests/reader.yaml`](manifests/reader.yaml) to the overlay, pins the reader image by
  digest and sets `READER_URL=http://reader:9100` on the backend.
- `verify` checks that the backend has `READER_URL` and that `/api/health` reports `MODEL_VERSION`.
  The real two-reader request then goes through the reader.

For an ALS model, nothing about the reader is applied, and `deploy.sh` deletes a reader left by an
earlier two-tower deploy (for example after a revert). `deploy.sh render` prints the manifests
either way without touching the cluster:

```sh
deploy/kubernetes/deploy.sh render                       # ALS: frontend + backend
MODEL_KIND=twotower deploy/kubernetes/deploy.sh render   # also reader + READER_URL
```

## Scaling demonstration

The backend is managed by its HorizontalPodAutoscaler, so scale it by changing the
autoscaler's minimum. A plain `kubectl scale` is undone by the autoscaler within seconds.

```sh
kubectl -n tastebridge get deployments,pods,hpa
kubectl -n tastebridge patch hpa backend --patch '{"spec":{"minReplicas":3}}'   # scale up to 3
kubectl -n tastebridge get pods -l app.kubernetes.io/name=backend -o wide -w      # watch 3 become Ready
kubectl -n tastebridge patch hpa backend --patch '{"spec":{"minReplicas":1}}'   # allow 1 again
```

After the minimum returns to 1, the autoscaler removes the extra pods once CPU has stayed low
for its 5-minute stabilization window. [`docs/ms5/kubernetes/scaling-record.txt`](../../docs/ms5/kubernetes/scaling-record.txt)
records an actual run: 3 backend pods Ready on three nodes while `/api/health` kept serving.

## Rollback and teardown

```sh
kubectl -n tastebridge rollout undo deployment/frontend   # previous frontend revision
kubectl -n tastebridge rollout history deployment/frontend
gcloud container clusters delete tastebridge --region us-central1   # stops all cluster costs
```

## Cost

Autopilot bills the pods' requested CPU and memory (here 2 × 0.25 vCPU / 0.5 GiB at the
minimum scale, plus 0.25 vCPU / 1 GiB for the reader when a two-tower model is served) and the
load balancer, roughly a few dollars per day while the cluster runs.
Delete the cluster after the showcase.

## Known limits

- The public URL is plain HTTP on the load balancer's IP.
- The backend image is the MS3 release build. Backend source has not changed since, so it is
  reused; set `BACKEND_IMAGE=...@sha256:...` to deploy a newer build.
