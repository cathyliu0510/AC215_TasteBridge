#!/usr/bin/env bash
# Deploy TasteBridge (frontend + backend with the model named in model.env, plus the two-tower
# reader service when that model is a two-tower one) to GKE Autopilot.
#
#   deploy/kubernetes/deploy.sh cluster   # one-time: create the Autopilot cluster (costs money while it exists)
#   deploy/kubernetes/deploy.sh deploy    # build + push the images, pin them by digest, apply, wait, verify
#   deploy/kubernetes/deploy.sh build     # only build + push the images; prints their digest references
#   deploy/kubernetes/deploy.sh verify    # check the public app serves the expected model
#   deploy/kubernetes/deploy.sh status    # pods, autoscalers, services and the public URL
#   deploy/kubernetes/deploy.sh render    # print the manifests `deploy` would apply (needs kubectl only)
#
# Needs gcloud (signed in), kubectl, gke-gcloud-auth-plugin, curl, python3 and Docker with
# buildx using the `docker` driver. Settings can be overridden with environment variables.
set -euo pipefail

PROJECT="${PROJECT:-tastebridge-511403}"
REGION="${REGION:-us-central1}"
CLUSTER="${CLUSTER:-tastebridge}"
NAMESPACE="tastebridge"
REGISTRY="${REGION}-docker.pkg.dev/${PROJECT}/tastebridge-app"
ROLLOUT_TIMEOUT="${ROLLOUT_TIMEOUT:-600s}"
READER_URL="http://reader:9100"  # the reader Service (manifests/reader.yaml), inside the namespace

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# The served model (MODEL_IMAGE, MODEL_VERSION, MODEL_KIND, EXPECTED_FINGERPRINT, EXPECTED_BOOKS)
# comes from model.env, which only changes through a reviewed pull request (retrain.yml opens one
# after a model passes the gate). Only its model files are reused (see Dockerfile.backend); the
# backend code is rebuilt from this checkout. Variables already set in the environment win.
while IFS='=' read -r key value; do
  [[ "$key" =~ ^[A-Z_][A-Z0-9_]*$ ]] || continue
  value="${value%$'\r'}"
  [[ -n "${!key:-}" ]] || printf -v "$key" '%s' "$value"
done < "${HERE}/model.env"
for key in MODEL_IMAGE MODEL_VERSION MODEL_KIND EXPECTED_FINGERPRINT EXPECTED_BOOKS; do
  [[ -n "${!key:-}" ]] || { printf 'error: %s is not set in model.env\n' "$key" >&2; exit 1; }
done
ROOT="$(cd "${HERE}/../.." && pwd)"
OVERLAY="${HERE}/.overlay"
DOCKER_CONFIG_DIR=""

log() { printf '\n==> %s\n' "$*" >&2; }
die() { printf 'error: %s\n' "$*" >&2; exit 1; }
require() { for tool in "$@"; do command -v "$tool" >/dev/null || die "$tool is not on PATH"; done; }
cleanup() { [[ -n "$DOCKER_CONFIG_DIR" ]] && rm -rf "$DOCKER_CONFIG_DIR"; return 0; }
trap cleanup EXIT

create_cluster() {
  require gcloud
  if gcloud container clusters describe "$CLUSTER" --region "$REGION" --project "$PROJECT" >/dev/null 2>&1; then
    log "Cluster $CLUSTER already exists in $REGION"
  else
    log "Creating GKE Autopilot cluster $CLUSTER in $REGION (takes ~5-10 minutes)"
    gcloud container clusters create-auto "$CLUSTER" --region "$REGION" --project "$PROJECT"
  fi
}

connect() {
  require gcloud kubectl gke-gcloud-auth-plugin
  gcloud container clusters get-credentials "$CLUSTER" --region "$REGION" --project "$PROJECT" >/dev/null
}

# A throwaway Docker config that adds only the registry login helper, so the user's
# ~/.docker/config.json is never changed. Keeps the current Docker endpoint and buildx plugin.
docker_cmd() {
  if [[ -z "$DOCKER_CONFIG_DIR" ]]; then
    require docker docker-credential-gcloud
    DOCKER_CONFIG_DIR="$(mktemp -d)"
    [[ -d "${HOME}/.docker/cli-plugins" ]] && ln -s "${HOME}/.docker/cli-plugins" "${DOCKER_CONFIG_DIR}/cli-plugins"
    printf '{"credHelpers":{"%s-docker.pkg.dev":"gcloud"},"cliPluginsExtraDirs":[%s]}\n' "$REGION" \
      '"/opt/homebrew/lib/docker/cli-plugins","/usr/local/lib/docker/cli-plugins","/usr/libexec/docker/cli-plugins"' \
      > "${DOCKER_CONFIG_DIR}/config.json"
    export DOCKER_HOST="${DOCKER_HOST:-$(docker context inspect --format '{{.Endpoints.docker.Host}}')}"
  fi
  DOCKER_CONFIG="$DOCKER_CONFIG_DIR" docker "$@"
}

release_tag() {
  local tag
  tag="$(git -C "$ROOT" rev-parse --short=12 HEAD)"
  if [[ -n "$(git -C "$ROOT" status --porcelain -- frontend/prototype src/backend src/models/twotower deploy/kubernetes)" ]]; then
    tag="${tag}-dirty"
    printf 'warning: uncommitted app or deploy changes; tagging %s\n' "$tag" >&2
  fi
  printf '%s\n' "$tag"
}

pushed_digest() {  # image name, tag -> full reference pinned by digest
  local digest
  digest="$(gcloud artifacts docker images describe "${REGISTRY}/$1:$2" --project "$PROJECT" \
    --format='value(image_summary.digest)')"
  [[ "$digest" == sha256:* ]] || die "could not read the pushed $1 digest"
  printf '%s/%s@%s\n' "$REGISTRY" "$1" "$digest"
}

push_frontend() {
  local tag="$1"
  log "Building frontend (linux/amd64) -> ${REGISTRY}/frontend:${tag}"
  docker_cmd buildx build --platform linux/amd64 --push --tag "${REGISTRY}/frontend:${tag}" \
    "${ROOT}/frontend/prototype" >&2
  pushed_digest frontend "$tag"
}

push_backend() {
  local tag="$1" base="tastebridge-backend-base:$1"
  log "Building backend code (linux/amd64)"
  docker_cmd buildx build --platform linux/amd64 --load --tag "$base" "${ROOT}/src/backend" >&2
  log "Adding the locked model from ${MODEL_IMAGE%@*} -> ${REGISTRY}/backend:${tag}"
  docker_cmd buildx build --platform linux/amd64 --push --tag "${REGISTRY}/backend:${tag}" \
    --build-arg "BASE_IMAGE=${base}" --build-arg "MODEL_IMAGE=${MODEL_IMAGE}" \
    --file "${HERE}/Dockerfile.backend" "$HERE" >&2
  pushed_digest backend "$tag"
}

# The reader service: the two-tower code on CPU-only PyTorch (src/models/twotower/Dockerfile) plus
# /artifacts/reader from the same MODEL_IMAGE as the backend, so both come from one training run.
push_reader() {
  local tag="$1" base="tastebridge-reader-base:$1"
  log "Building reader service code (linux/amd64, CPU-only PyTorch)"
  docker_cmd buildx build --platform linux/amd64 --load --tag "$base" --build-arg TORCH=cpu \
    --build-arg "GIT_COMMIT=$(git -C "$ROOT" rev-parse HEAD)" \
    --file "${ROOT}/src/models/twotower/Dockerfile" "${ROOT}/src" >&2
  log "Adding the reader files of ${MODEL_VERSION} from ${MODEL_IMAGE%@*} -> ${REGISTRY}/reader:${tag}"
  docker_cmd buildx build --platform linux/amd64 --push --tag "${REGISTRY}/reader:${tag}" \
    --build-arg "BASE_IMAGE=${base}" --build-arg "MODEL_IMAGE=${MODEL_IMAGE}" \
    --file "${HERE}/Dockerfile.reader" "$HERE" >&2
  pushed_digest reader "$tag"
}

image_entry() {  # name, full image reference pinned by digest
  local name="$1" ref="$2"
  [[ "$ref" == *@sha256:* ]] || die "$name image must be pinned by digest: $ref"
  printf '  - name: %s\n    newName: %s\n    digest: %s\n' "$name" "${ref%@*}" "${ref#*@}"
}

# The overlay deploy.sh applies: the base manifests with every image pinned by digest. A reader
# image (two-tower models only) adds manifests/reader.yaml and points the backend at it.
write_overlay() {
  local backend_image="$1" frontend_image="$2" reader_image="${3:-}"
  rm -rf "$OVERLAY"
  mkdir -p "$OVERLAY"
  {
    printf 'apiVersion: kustomize.config.k8s.io/v1beta1\nkind: Kustomization\nnamespace: %s\n' "$NAMESPACE"
    printf 'resources:\n  - ../manifests\n'
    [[ -n "$reader_image" ]] && printf '  - reader.yaml\n'
    printf 'images:\n'
    image_entry backend "$backend_image"
    image_entry frontend "$frontend_image"
    if [[ -n "$reader_image" ]]; then
      image_entry reader "$reader_image"
      printf 'patches:\n  - target: {group: apps, version: v1, kind: Deployment, name: backend}\n'
      printf '    patch: |-\n      - op: add\n        path: /spec/template/spec/containers/0/env/-\n'
      printf '        value: {name: READER_URL, value: "%s"}\n' "$READER_URL"
    fi
  } > "${OVERLAY}/kustomization.yaml"
  # Kustomize only reads files inside the overlay folder, so it gets its own copy.
  [[ -z "$reader_image" ]] || cp "${HERE}/manifests/reader.yaml" "${OVERLAY}/reader.yaml"
}

apply_manifests() {
  local reader_image="${3:-}"
  write_overlay "$@"
  log "Applying manifests"
  kubectl apply -k "$OVERLAY" >&2
  if [[ -n "$reader_image" ]]; then
    log "Waiting for the reader service (loads PyTorch and the model at startup)"
    kubectl -n "$NAMESPACE" rollout status deployment/reader --timeout "$ROLLOUT_TIMEOUT" >&2
  else
    # An ALS model needs no reader; remove one left by an earlier two-tower deploy (e.g. a revert).
    kubectl -n "$NAMESPACE" delete deployment/reader service/reader hpa/reader --ignore-not-found >&2
  fi
  log "Waiting for the rollout (backend loads and validates the model at startup)"
  kubectl -n "$NAMESPACE" rollout status deployment/backend --timeout "$ROLLOUT_TIMEOUT" >&2
  kubectl -n "$NAMESPACE" rollout status deployment/frontend --timeout "$ROLLOUT_TIMEOUT" >&2
}

external_ip() {
  local ip=""
  for _ in $(seq 1 60); do
    ip="$(kubectl -n "$NAMESPACE" get service frontend -o jsonpath='{.status.loadBalancer.ingress[0].ip}' 2>/dev/null || true)"
    [[ -n "$ip" ]] && { printf '%s\n' "$ip"; return; }
    sleep 5
  done
  die "the load balancer has no external IP yet; run '$0 status' again shortly"
}

# The public app must serve the expected model through the frontend relay, and a real
# five-favorites-per-reader recommendation must succeed.
verify() {
  require curl python3
  local base="http://$(external_ip)" health
  log "Verifying ${base}"
  for _ in $(seq 1 30); do
    health="$(curl -fsS --max-time 10 "${base}/api/health" 2>/dev/null)" && break
    sleep 5
  done
  [[ -n "${health:-}" ]] || die "${base}/api/health did not answer"
  # A two-tower backend must be pointed at the reader (else it would rank with the averaging rule);
  # an ALS backend must not be. A reader serving another model makes /api/recommend fail below.
  local reader_url
  reader_url="$(kubectl -n "$NAMESPACE" get deployment backend \
    -o jsonpath='{.spec.template.spec.containers[0].env[?(@.name=="READER_URL")].value}')"
  if [[ "$MODEL_KIND" == twotower ]]; then
    [[ "$reader_url" == "$READER_URL" ]] || die "the backend's READER_URL is '${reader_url}', expected ${READER_URL}"
  else
    [[ -z "$reader_url" ]] || die "an ALS model is served but the backend still has READER_URL=${reader_url}"
  fi
  EXPECTED_FINGERPRINT="$EXPECTED_FINGERPRINT" EXPECTED_BOOKS="$EXPECTED_BOOKS" BASE="$base" HEALTH="$health" \
  MODEL_VERSION="$MODEL_VERSION" MODEL_KIND="$MODEL_KIND" python3 - <<'PY'
import json, os, urllib.request

health = json.loads(os.environ["HEALTH"])
assert health["artifact_fingerprint"] == os.environ["EXPECTED_FINGERPRINT"], f"wrong model: {health}"
assert health["model_version"] == os.environ["MODEL_VERSION"], f"wrong model version: {health}"
assert health["num_books"] == int(os.environ["EXPECTED_BOOKS"]), f"wrong catalogue size: {health}"

def get(path):
    with urllib.request.urlopen(os.environ["BASE"] + path, timeout=15) as reply:
        return json.load(reply)

ids = [book["book_id"] for book in get("/api/books/search?q=the&limit=10")]
assert len(ids) == 10, f"search returned {len(ids)} books"
request = urllib.request.Request(
    os.environ["BASE"] + "/api/recommend", method="POST", headers={"Content-Type": "application/json"},
    data=json.dumps({"reader_a": ids[:5], "reader_b": ids[5:], "k": 5}).encode())
with urllib.request.urlopen(request, timeout=30) as reply:
    body = json.load(reply)
picked = {item["book"]["book_id"] for item in body["recommendations"]}
assert len(picked) == 5 and not picked & set(ids), "recommendations are not five new books"
assert body["artifact_fingerprint"] == health["artifact_fingerprint"], "recommend used a different model"
print(f"verified: {health['model_version']} ({os.environ['MODEL_KIND']}) | {health['num_books']} books | "
      f"fingerprint {health['artifact_fingerprint'][:12]} | 5 recommendations")
PY
  printf '%s/a/?api=1\n' "$base"
}

status() {
  connect
  kubectl -n "$NAMESPACE" get deployments,pods,hpa,services -o wide
  printf '\nPublic URL: http://%s/a/?api=1\n' "$(external_ip)"
}

# A two-tower model scores readers through the reader service (manifests/reader.yaml). Without
# it, refuse instead of silently serving the two-tower's vectors with the averaging rule, which
# scores below the gate (docs/ms5/model-validation.md).
check_servable() {
  case "$MODEL_KIND" in
    als) ;;
    twotower)
      [[ -f "${HERE}/manifests/reader.yaml" ]] ||
        die "model.env names a two-tower model ($MODEL_VERSION) but manifests/reader.yaml does not exist" ;;
    *) die "unknown MODEL_KIND in model.env: $MODEL_KIND" ;;
  esac
}

main() {
  case "${1:-}" in
    cluster) create_cluster ;;
    deploy)
      require git gcloud
      check_servable
      local tag backend_image frontend_image reader_image=""
      tag="$(release_tag)"
      backend_image="${BACKEND_IMAGE:-$(push_backend "$tag")}"
      frontend_image="${FRONTEND_IMAGE:-$(push_frontend "$tag")}"
      [[ "$MODEL_KIND" != twotower ]] || reader_image="${READER_IMAGE:-$(push_reader "$tag")}"
      connect
      apply_manifests "$backend_image" "$frontend_image" "$reader_image"
      verify ;;
    build)
      require git gcloud
      check_servable
      local tag
      tag="$(release_tag)"
      printf 'BACKEND_IMAGE=%s\nFRONTEND_IMAGE=%s\n' "$(push_backend "$tag")" "$(push_frontend "$tag")"
      [[ "$MODEL_KIND" != twotower ]] || printf 'READER_IMAGE=%s\n' "$(push_reader "$tag")" ;;
    render)
      # Placeholder digests unless BACKEND_IMAGE / FRONTEND_IMAGE / READER_IMAGE are set.
      require kubectl
      check_servable
      local placeholder="@sha256:$(printf '0%.0s' {1..64})" reader_image=""
      [[ "$MODEL_KIND" != twotower ]] || reader_image="${READER_IMAGE:-${REGISTRY}/reader${placeholder}}"
      write_overlay "${BACKEND_IMAGE:-${REGISTRY}/backend${placeholder}}" \
        "${FRONTEND_IMAGE:-${REGISTRY}/frontend${placeholder}}" "$reader_image"
      kubectl kustomize "$OVERLAY" ;;
    verify) connect; verify ;;
    status) status ;;
    *) sed -n '2,14p' "$0"; exit 2 ;;
  esac
}

main "$@"
