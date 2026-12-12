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

| File | Purpose |
| --- | --- |
| [`manifests/`](manifests/) | Namespace, Deployments, Services and autoscalers (Kustomize) |
| [`deploy.sh`](deploy.sh) | Create the cluster; build + push both images, deploy, verify; show status |
| [`Dockerfile.backend`](Dockerfile.backend) | Backend code + locked model files from the verified release image |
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
it rolls the model back. A model with `MODEL_KIND=twotower` also needs the reader service, so
`deploy.sh` refuses it while `manifests/reader.yaml` does not exist.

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
minimum scale) plus the load balancer, roughly a few dollars per day while the cluster runs.
Delete the cluster after the showcase.

## Known limits

- The public URL is plain HTTP on the load balancer's IP.
- The backend image is the MS3 release build. Backend source has not changed since, so it is
  reused; set `BACKEND_IMAGE=...@sha256:...` to deploy a newer build.
