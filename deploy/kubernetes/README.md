# TasteBridge on Kubernetes

Two readers can use the same HTTPS desk from different devices. The Node frontend serves the friend invitation at `/join`, the private return link at `/mine`, and the reading desk at `/s`. It relays authorized API requests to FastAPI. At least two backend pods share one PostgreSQL database. A reader can return after a pod is replaced and retrieve the same favorites, shortlist and votes. The backend image carries the locked 5,000-book B2 ALS export. The deployment verifier checks its fingerprint against `cb4457b668e3561692d557a44a54378966fc400719120162c2838a76258e0164`.

The [local review](#local-review-with-kind) exercises the app and database on kind. The [GKE release](#gke-release) uses a Google-managed certificate, an external Ingress and an independently managed database. The GKE controller, domain, certificate, database route and IAM need verification in the target project.

## Local review with kind

Use a local Docker context, kind, kubectl, uv, Node 24 and Chromium. From the repo root, set the Docker context and kind cluster name to the ones on your machine. The sample defaults to the checked-in 52-book fixture. Set `ARTIFACT_DIR` to the directory with the approved four-file ALS export to exercise all 5,000 books.

```bash
export LOCAL_DOCKER=desktop-linux KIND_CLUSTER=tastebridge-review
export ARTIFACT_DIR="${ARTIFACT_DIR:-$PWD/src/backend/sample_artifacts}"
export KUBE_TEST_CONFIG="$PWD/.integration-runtime/kubernetes/kubeconfig"
export KUBE_TEST_CONTEXT="kind-$KIND_CLUSTER"

# For a new local kind cluster, run these two commands once.
mkdir -p .integration-runtime/kubernetes
DOCKER_CONTEXT="$LOCAL_DOCKER" kind create cluster --name "$KIND_CLUSTER" --kubeconfig "$KUBE_TEST_CONFIG"

uv sync --project src/backend --frozen
uv run --project src/backend --frozen python tools/kubernetes_sandbox.py \
  --cluster "$KIND_CLUSTER" --docker-context "$LOCAL_DOCKER" --artifact-dir "$ARTIFACT_DIR"

kubectl --kubeconfig "$KUBE_TEST_CONFIG" --context "$KUBE_TEST_CONTEXT" -n tb-remote-review \
  port-forward --address 127.0.0.1 service/frontend 14276:80
```

Open `http://127.0.0.1:14276/` and choose **Start together**. Loopback supports the browser's secure-context APIs. A loopback invitation works for independent browser profiles on that computer. Friends on other networks need the public HTTPS deployment below.

With port forwarding still running, open another shell with the same `KUBE_TEST_CONFIG`, `KUBE_TEST_CONTEXT` and `ARTIFACT_DIR` values. The harness creates test pairs, interrupts PostgreSQL and replaces backend pods in the owned `tb-remote-review` namespace. Use that namespace for disposable review data.

```bash
npm install --prefix .integration-runtime/browser playwright@1.65.2
.integration-runtime/browser/node_modules/.bin/playwright install chromium
KUBE_TEST_CONFIG="$KUBE_TEST_CONFIG" KUBE_TEST_CONTEXT="$KUBE_TEST_CONTEXT" \
REMOTE_BASE_URL=http://127.0.0.1:14276 REMOTE_EVIDENCE_DIR=.integration-runtime/kubernetes/browser \
  node frontend/prototype/tools/remote-browser.mjs
```

The sandbox installer saves manifests and pod/PVC information under `.integration-runtime/kubernetes/`. The browser harness saves `result.json` and screenshots in the evidence directory. A normal reinstall retains the PostgreSQL PVC. To retire the review, pass `--cleanup` with the same cluster and Docker context to `tools/kubernetes_sandbox.py`. Cleanup deletes the owned namespace, its PVC and its test pairs.

## GKE release

This is a manual release derived from the repository's [MS5 GKE deployment](https://github.com/cathyliu0510/AC215_TasteBridge/tree/df2212ade0404f5e1224e62ded24da8579792536/deploy/kubernetes). The `deploy` command targets an existing regional cluster. App CI on this branch builds and checks the app.

### Prepare the target

1. Choose an existing VPC-native GKE Autopilot cluster, an existing Artifact Registry repository named `tastebridge-app`, and a domain you control. Install gcloud, kubectl with Kustomize, `gke-gcloud-auth-plugin`, and Python 3. Building images also uses local Docker with the buildx `docker` driver, linux/amd64 support and `docker-credential-gcloud`. Prebuilt digest references skip Docker.
2. Reserve a global, external Premium Tier IPv4 address in that project. Point the domain's public A record at it. Every published address for this hostname must reach this Ingress. The supplied configuration serves one IPv4 address. The external GKE Ingress controller and its ManagedCertificate, FrontendConfig and BackendConfig APIs must be available. Allow the Google load balancer and health probes to reach the frontend pod's port 8080, including any Shared VPC firewall setup. [GKE managed certificates](https://docs.cloud.google.com/kubernetes-engine/docs/how-to/secure-traffic-management) · [GKE Ingress configuration](https://docs.cloud.google.com/kubernetes-engine/docs/how-to/ingress-configuration)
3. Provision a persistent PostgreSQL database that every backend pod can reach, with working DNS, firewall routing, backup and restore. This release supports a direct TLS connection with server identity verification. The database hostname in the DSN must match its certificate. A private Cloud SQL endpoint needs suitable private networking and a matching server certificate. An environment that requires the Cloud SQL Auth Proxy also needs a separate proxy/identity integration before using this release.
4. Use a dedicated database or schema. Give the application role CONNECT, USAGE and initial CREATE on its schema and a consistent search path on every connection. Startup takes a transaction advisory lock before creating `reading_sessions` and `reading_capabilities`. After initialization, both tables need SELECT, INSERT, UPDATE and DELETE. Keep the same database across rollouts. [Session storage and expiration](../../docs/remote-readers.md#postgresql-and-deployment)
5. The release operator needs cluster credential discovery, permission to read the named global address and the named Kubernetes Secret, and namespace-scoped rights to get, watch and apply these workloads, Services, autoscalers and Ingress resources. The build identity needs Artifact Registry read access to the model image and write access to the destination. The cluster's image-pull identity needs read access to the published images. The historical `admin-setup.sh` also grants project IAM and configures a GitHub deployment identity. Manual deployment uses the operator's own credentials.

Set these values to the approved release target. The original MS5 target used project `tastebridge-511403`, region `us-central1` and cluster `tastebridge`. Commands take all three explicitly.

```bash
export PROJECT='your-project-id' REGION='us-central1' CLUSTER='your-cluster'
export PUBLIC_ORIGIN='https://books.your-domain.org'
export GKE_STATIC_IP_NAME='your-reserved-address-name'
```

### Install the application Secret

Prepare a restricted file outside the checkout. It should contain exactly one PostgreSQL URI without a trailing newline. Percent-encode special characters in the user and password. For a private CA, place the provider's PEM trust bundle in a second file and use this URI format.

```text
postgresql://tastebridge:ENCODED_PASSWORD@db.your-domain.org:5432/tastebridge?sslmode=verify-full&sslrootcert=/var/run/tastebridge/postgres/ca.crt
```

For a provider signed by a public CA trusted by the container, use `sslrootcert=/etc/ssl/certs/ca-certificates.crt` and omit the `ca.crt` entry below. The deployment projects only the optional CA file into the container. The DSN enters the backend through the required Secret key `url`.

A namespace administrator installs the Secret as a separate operation. Set `DB_URL_FILE` and `DB_CA_FILE` to the protected local file paths. This Bash block uses a private kubeconfig and selects the expected context on every cluster command.

```bash
(
  set -euo pipefail
  umask 077
  directory="$(mktemp -d)"
  trap 'rm -rf -- "$directory"' EXIT
  export KUBECONFIG="$directory/kubeconfig"
  gcloud container clusters get-credentials "$CLUSTER" --project "$PROJECT" --region "$REGION"
  context="gke_${PROJECT}_${REGION}_${CLUSTER}"
  k=(kubectl --kubeconfig "$KUBECONFIG" --context "$context")
  "${k[@]}" create namespace tastebridge --dry-run=client -o yaml | "${k[@]}" apply -f -
  "${k[@]}" -n tastebridge create secret generic tastebridge-session-database \
    --from-file=url="$DB_URL_FILE" --from-file=ca.crt="$DB_CA_FILE" --dry-run=client -o yaml |
    "${k[@]}" -n tastebridge apply --server-side --field-manager=tastebridge-db-admin -f -
)
```

Rotate the Secret through the same administrator. A subsequent `deploy` includes its resource version in the backend pod template to roll replicas onto the new value. Coordinate database password rotation so existing connections can complete.

### Render, apply and verify

For an offline review, use the public origin, static address name and two digest-pinned image references. Rendering uses temporary files and local Kustomize.

```bash
export BACKEND_IMAGE='REGISTRY/PROJECT/tastebridge-app/backend@sha256:FULL_DIGEST'
export FRONTEND_IMAGE='REGISTRY/PROJECT/tastebridge-app/frontend@sha256:FULL_DIGEST'
deploy/kubernetes/deploy.sh render > /tmp/tastebridge-release.yaml
uv run --script deploy/kubernetes/check_schemas.py --kubernetes-version v1.35.0 < /tmp/tastebridge-release.yaml
uv run --frozen --project src/backend pytest -q tools/tests/test_kubernetes_deployment.py
```

Replace each image placeholder with the actual registry path and its 64-character digest. The render includes both Deployments, both autoscalers, the internal Services and GKE HTTPS resources. Database credentials and a database server are supplied independently. The optional schema check reads published schemas and validates the local manifest. Set its version to the Kubernetes release you want to check. GKE-specific admission policies and actual routing are checked on the target during deployment.

An authorized operator can check the target and release the application with these commands.

```bash
deploy/kubernetes/deploy.sh preflight
deploy/kubernetes/deploy.sh deploy
```

`preflight` obtains credentials in a temporary kubeconfig, checks the intended cluster identity and reserved address, and checks the Secret's URL format and TLS mode without printing its value. With both image digests set, it also submits the exact manifest for strict server-side admission dry-run. Backend readiness checks database connectivity and table access after startup.

To build from the checkout, unset both image variables. `deploy` checks the database Secret and address before building. `deploy.sh build` can also push both images separately and print their digest references. Each backend build copies the locked model from the digest in `deploy.sh`. For another registry, set `MODEL_IMAGE` to a readable, digest-pinned copy. Buildx records the digest it pushed for each image. Deployments use those digests.

The frontend Service uses container-native network endpoints. The load balancer checks `/healthz` on pod port 8080 and redirects HTTP to HTTPS. FastAPI serves `/health` for liveness and `/ready` for PostgreSQL readiness. The backend HPA keeps 2–3 replicas. The frontend HPA keeps 1–3. Peer requests can reach different pods throughout a session.

`deploy` rolls out the backend first and waits for the new API and database to be ready before switching the frontend. It then waits for an Active certificate and the expected Ingress IP. The public verifier checks DNS, an HTTP-to-HTTPS redirect, the TLS-protected invite and return pages, PostgreSQL readiness, the catalogue fingerprint and a same-device recommendation. It creates one expiring test pair, joins the friend role, selects five books per role and votes through to the same final choice. It prints the public origin after these checks succeed.

On a first release, certificate and load balancer provisioning can take hours. If the certificate wait expires, inspect `deploy.sh status`, DNS and the Ingress/ManagedCertificate events, then rerun `deploy.sh verify`. The timeouts can be set with `ROLLOUT_TIMEOUT` and `CERT_TIMEOUT`. Migrating an older MS5 release changes the frontend Service from an HTTP LoadBalancer to a ClusterIP behind the new Ingress. Plan the old-IP cutover before applying to an existing public service.

A rollback can deploy the last known-good compatible frontend and backend digest pair against the same database. Retain the Secret, database and reserved domain/IP. The preflight detects a domain change on an existing managed certificate. Stage a new certificate before switching the public hostname. [GKE certificate migration](https://docs.cloud.google.com/kubernetes-engine/docs/how-to/secure-traffic-management)
