# Kubernetes deployment (MS5)

TasteBridge runs on a **GKE Autopilot** cluster in `tastebridge-511403` / `us-central1`.
It serves the gate-approved **M1 two-tower** model (TEST least-misery Min-Recall@10 0.047 against
the 0.042 bar), so it runs three app services plus the MCP server for AI agents:

```text
Internet ──► LoadBalancer :80 ──► frontend pods (Node, :8080) ──/api/*──► backend :9000 (FastAPI,
                                                                            book vectors, ranking)
Internet ──► LoadBalancer :80 ──► mcp pods (/mcp, :8000) ─────────────────────▲   │ POST /taste
                                                                                  ▼
                                                                          reader :9100 (two_tower.pt)
```

- **frontend** is the public entry point for people. It serves the app and relays an allow-list
  of `/api/*` calls to the internal `backend` Service.
- **mcp** is the public entry point for AI agents: the [MCP server](../../src/mcp/) over
  streamable HTTP at `http://35.255.219.86/mcp`, on its own load balancer. It calls the same internal
  `backend` Service, so it always uses the served model. It is stateless and read-only
  (search, book details, two-reader picks) and has no login of its own.
- **backend** is internal (`ClusterIP`). Its image is the current backend code plus the model's
  four files (fingerprint `9186a8832eac…`), copied from a model image pinned by digest by
  [`Dockerfile.backend`](Dockerfile.backend), so neither pods nor CI need bucket access.
- **reader** is internal too. It turns a reader's favourites into interest vectors with
  `two_tower.pt`; see [Serving the two-tower model](#serving-the-two-tower-model). The backend validates the
  four model files at startup; a startup probe holds traffic until `/health` answers.
- Every image is pinned **by digest**, so a pod always runs exactly the image that was built
  and checked. Feedback votes go to stdout, which GKE sends to Cloud Logging.
- Each Deployment has a HorizontalPodAutoscaler (1–3 pods at 70% CPU).

| File | Purpose |
| --- | --- |
| [`manifests/`](manifests/) | Namespace, Deployments, Services and autoscalers (Kustomize) |
| [`deploy.sh`](deploy.sh) | Create the cluster; build + push the images, deploy, verify; show status |
| [`manifests/mcp.yaml`](manifests/mcp.yaml) | MCP server for AI agents (image built from [`src/mcp`](../../src/mcp/)) |
| [`Dockerfile.backend`](Dockerfile.backend) | Backend code + locked model files from the verified release image |
| [`model.env`](model.env) | The served model: image digest, version, kind, expected fingerprint and book count |
| [`admin-setup.sh`](admin-setup.sh) | One-time owner setup: APIs, operator access, keyless GitHub deploy identity |
| [`manifests/reader.yaml`](manifests/reader.yaml) | Two-tower reader service; deployed only when `MODEL_KIND=twotower` |
| [`Dockerfile.reader`](Dockerfile.reader) | Two-tower package (CPU torch) + the reader's model folder |
| [`twotower_acceptance.py`](twotower_acceptance.py) | Checks the deployed two-tower path reproduces the offline TEST scores |
| [`preview/`](preview/) | Two-device link: the app plus PostgreSQL sessions behind HTTPS, in its own namespace ([below](#two-device-link-https--postgresql)) |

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
deploy/kubernetes/deploy.sh deploy    # build + push the images, apply, wait, verify, print the URL
deploy/kubernetes/deploy.sh status    # pods, autoscalers, services, the public URL and MCP endpoint
deploy/kubernetes/deploy.sh verify    # re-check the live app
```

`deploy` fails unless the public app, through the frontend relay, reports the expected model
fingerprint and 5,000 books and returns five new books for a real two-reader request. It also
calls the MCP server's `search_books` and `recommend_for_two` tools over its public endpoint and
checks the picks come from the expected model. It then prints the public URL, for example
`http://<EXTERNAL-IP>/a/?api=1`.

To use the deployed MCP server from Claude Code:
`claude mcp add --transport http tastebridge http://35.255.219.86/mcp`. Hosts that only accept HTTPS
connectors (such as claude.ai) need the local setup in [`src/mcp/README.md`](../../src/mcp/README.md).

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
it rolls the model back. For a two-tower model, `deploy.sh` also deploys the reader service (below).
Environment variables with the same names override `model.env` for a one-off deploy, such as the
trial copy below.

## Serving the two-tower model

The M1 two-tower model scores a reader with several interest vectors, so it needs a third
service. The **reader** service (`src/models/twotower/twotower/serve.py`) turns a reader's
favourites into those vectors; the backend keeps the book vectors and does the scoring and ranking.

```text
frontend ──/api/*──► backend (book vectors, ranking) ──POST /taste──► reader (two_tower.pt)
```

Set `MODEL_KIND=twotower` and point `MODEL_IMAGE` at a model image that holds both
`/artifacts/current/` (the backend's four files) and `/artifacts/reader/` (`two_tower.pt`,
`items.json`, `params.json`, `meta.json`). `deploy.sh` then also builds the reader image, adds
[`manifests/reader.yaml`](manifests/reader.yaml) and sets `READER_URL=http://reader:9100` on the
backend. The backend refuses to score if the reader serves a different model version, and answers
503 while the reader is down, so a half-finished rollout never mixes two models.

To try a model next to the live app, deploy it to another namespace. It gets its own public IP:

```sh
NAMESPACE=tastebridge-twotower MODEL_KIND=twotower \
MODEL_IMAGE=us-central1-docker.pkg.dev/tastebridge-511403/tastebridge-app/model@sha256:... \
EXPECTED_FINGERPRINT=<four-file fingerprint> EXPECTED_BOOKS=5000 \
deploy/kubernetes/deploy.sh deploy
```

Then check that the deployed path gives the same TEST scores as the offline model (needs the
model folder and the DVC `processed/` data):

```sh
kubectl -n tastebridge-twotower port-forward svc/reader 9100:9100 &
kubectl -n tastebridge-twotower port-forward svc/backend 9000:9000 &
PYTHONPATH=src/backend:src/evaluation:src/models/twotower uv run --project src/models/twotower \
  python deploy/kubernetes/twotower_acceptance.py --model-dir MODEL --data-dir DATA \
  --reader-url http://localhost:9100 --api-url http://localhost:9000 --out OUT
```

Remove the trial copy with `kubectl delete namespace tastebridge-twotower`.

## Two-device link (HTTPS + PostgreSQL)

**Start together** (two readers on separate devices, [docs/remote-readers.md](../../docs/remote-readers.md))
needs a shared session store and HTTPS, which the plain-HTTP main link does not have. So it runs
as a second copy of the app in the `tastebridge-preview` namespace:
**https://34-96-88-93.sslip.io/s**.

```text
Internet ──HTTPS──► GCE Ingress (Google-managed certificate, HTTP→HTTPS redirect)
                      └─► frontend (REQUIRE_HTTPS=1) ──► backend (SESSION_DATABASE_URL, REQUIRE_SHARED_SESSIONS=1)
                                                           ├─► postgres (StatefulSet, 1 GiB volume)
                                                           └─► reader (two-tower model)
```

- [`preview/kustomization.yaml`](preview/kustomization.yaml) reuses `../manifests` and adds
  [`postgres.yaml`](preview/postgres.yaml), the [ingress](preview/ingress.yaml) and two patches:
  the backend uses PostgreSQL and is ready only once `/ready` reaches it; the frontend Service is
  internal, reachable only through the HTTPS ingress.
- [`preview/preview.sh`](preview/preview.sh) `up` generates the database password straight into a
  Kubernetes Secret (never on disk or in Git), pins the images by digest, adds the reader service
  when `model.env` names a two-tower model, rolls out, and requests the certificate for
  `<ingress-ip>.sslip.io`. `status` checks the link serves the model in `model.env` and reports
  `{"status":"ok","sessions":"postgresql"}`. `down` deletes the namespace and its database.
- It serves the same model and images as the main link. To reuse images already pushed by a main
  deploy, set `BACKEND_IMAGE`, `FRONTEND_IMAGE` and `READER_IMAGE`; otherwise it builds them with
  `deploy.sh build`.
- It is not redeployed on merge: run `preview.sh up` after changing the served model.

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

- The public URL and the MCP endpoint are plain HTTP on their load balancers' IPs.
- The MCP endpoint has no authentication. Its tools are read-only and call only routes the public
  app already exposes.
- The backend image is the MS3 release build. Backend source has not changed since, so it is
  reused; set `BACKEND_IMAGE=...@sha256:...` to deploy a newer build.
