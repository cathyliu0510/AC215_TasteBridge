#!/usr/bin/env bash
# Deploy TasteBridge (frontend, backend, the MCP server and, for a two-tower model, the reader
# service) to GKE Autopilot.
#
#   deploy/kubernetes/deploy.sh cluster   # one-time: create the Autopilot cluster (costs money while it exists)
#   deploy/kubernetes/deploy.sh deploy    # build + push the images, pin them by digest, apply, wait, verify
#   deploy/kubernetes/deploy.sh build     # only build + push the images; prints their digest references
#   deploy/kubernetes/deploy.sh verify    # check the app serves the expected model and the MCP server answers
#   deploy/kubernetes/deploy.sh status    # pods, autoscalers, services and the public URL
#
# Needs gcloud (signed in), kubectl, gke-gcloud-auth-plugin, curl, python3 and Docker with
# buildx using the `docker` driver. Settings can be overridden with environment variables.
set -euo pipefail

PROJECT="${PROJECT:-tastebridge-511403}"
REGION="${REGION:-us-central1}"
CLUSTER="${CLUSTER:-tastebridge}"
# Another namespace gives a separate copy of the app with its own public IP (e.g. to try a model
# before it replaces the live one): NAMESPACE=tastebridge-twotower deploy.sh deploy
NAMESPACE="${NAMESPACE:-tastebridge}"
REGISTRY="${REGION}-docker.pkg.dev/${PROJECT}/tastebridge-app"
ROLLOUT_TIMEOUT="${ROLLOUT_TIMEOUT:-600s}"

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# The served model (MODEL_IMAGE, MODEL_VERSION, MODEL_KIND, EXPECTED_FINGERPRINT, EXPECTED_BOOKS)
# comes from model.env, which only changes through a reviewed pull request (retrain.yml opens one
# after a model passes the gate). Only its model files are reused (see Dockerfile.backend and
# Dockerfile.reader); the code is rebuilt from this checkout. Variables already set in the
# environment win.
# als: the backend scores readers alone. twotower: the model image also holds the reader's model
# folder (/artifacts/reader), and the reader service (manifests/reader.yaml) runs next to the backend.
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
  if [[ -n "$(git -C "$ROOT" status --porcelain -- frontend/prototype src/backend src/mcp deploy/kubernetes)" ]]; then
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

push_reader() {
  local tag="$1" base="tastebridge-twotower-base:$1"
  log "Building the two-tower package with CPU torch (linux/amd64)"
  docker_cmd buildx build --platform linux/amd64 --load --tag "$base" --build-arg TORCH=cpu \
    --file "${ROOT}/src/models/twotower/Dockerfile" "${ROOT}/src" >&2
  log "Adding the reader's model folder from ${MODEL_IMAGE%@*} -> ${REGISTRY}/reader:${tag}"
  docker_cmd buildx build --platform linux/amd64 --push --tag "${REGISTRY}/reader:${tag}" \
    --build-arg "BASE_IMAGE=${base}" --build-arg "MODEL_IMAGE=${MODEL_IMAGE}" \
    --file "${HERE}/Dockerfile.reader" "$HERE" >&2
  pushed_digest reader "$tag"
}

push_mcp() {
  local tag="$1"
  log "Building the MCP server (linux/amd64) -> ${REGISTRY}/mcp:${tag}"
  docker_cmd buildx build --platform linux/amd64 --push --tag "${REGISTRY}/mcp:${tag}" "${ROOT}/src/mcp" >&2
  pushed_digest mcp "$tag"
}

two_tower() { [[ "$MODEL_KIND" == twotower ]]; }

check_model_kind() {
  case "$MODEL_KIND" in
    als | twotower) ;;
    *) die "MODEL_KIND must be als or twotower, got $MODEL_KIND" ;;
  esac
}

image_entry() {  # name, full image reference pinned by digest
  local name="$1" ref="$2"
  [[ "$ref" == *@sha256:* ]] || die "$name image must be pinned by digest: $ref"
  printf '  - name: %s\n    newName: %s\n    digest: %s\n' "$name" "${ref%@*}" "${ref#*@}"
}

apply_manifests() {
  local backend_image="$1" frontend_image="$2" mcp_image="$3" reader_image="${4:-}"
  write_overlay "$backend_image" "$frontend_image" "$mcp_image" "$reader_image"
  log "Applying manifests to namespace ${NAMESPACE}"
  kubectl apply -k "$OVERLAY" >&2
  log "Waiting for the rollout (backend loads and validates the model at startup)"
  if two_tower; then
    kubectl -n "$NAMESPACE" rollout status deployment/reader --timeout "$ROLLOUT_TIMEOUT" >&2
  fi
  kubectl -n "$NAMESPACE" rollout status deployment/backend --timeout "$ROLLOUT_TIMEOUT" >&2
  kubectl -n "$NAMESPACE" rollout status deployment/frontend --timeout "$ROLLOUT_TIMEOUT" >&2
  kubectl -n "$NAMESPACE" rollout status deployment/mcp --timeout "$ROLLOUT_TIMEOUT" >&2
}

# The generated overlay: images pinned by digest, the namespace, and for a two-tower model the
# reader service plus READER_URL on the backend.
write_overlay() {
  local backend_image="$1" frontend_image="$2" mcp_image="$3" reader_image="$4"
  mkdir -p "$OVERLAY"
  rm -f "${OVERLAY}/reader.yaml"
  # kustomize loads single files only from inside the overlay, so the reader manifest is copied in.
  two_tower && cp "${HERE}/manifests/reader.yaml" "${OVERLAY}/reader.yaml"
  {
    printf 'apiVersion: kustomize.config.k8s.io/v1beta1\nkind: Kustomization\n'
    printf 'namespace: %s\n' "$NAMESPACE"
    printf 'resources:\n  - ../manifests\n'
    two_tower && printf '  - reader.yaml\n'
    printf 'images:\n'
    image_entry backend "$backend_image"
    image_entry frontend "$frontend_image"
    image_entry mcp "$mcp_image"
    two_tower && image_entry reader "$reader_image"
    if [[ "$NAMESPACE" != tastebridge ]]; then
      printf 'patches:\n  - target: {kind: Namespace, name: tastebridge}\n'
      printf '    patch: |-\n      - {op: replace, path: /metadata/name, value: %s}\n' "$NAMESPACE"
    fi
    if two_tower; then
      [[ "$NAMESPACE" != tastebridge ]] || printf 'patches:\n'
      printf '  - target: {kind: Deployment, name: backend}\n'
      printf '    patch: |-\n      - op: add\n        path: /spec/template/spec/containers/0/env/-\n'
      printf '        value: {name: READER_URL, value: "http://reader:9100"}\n'
    fi
  } > "${OVERLAY}/kustomization.yaml"
}

external_ip() {  # service name (default frontend) -> its load balancer IP
  local service="${1:-frontend}" ip=""
  for _ in $(seq 1 60); do
    ip="$(kubectl -n "$NAMESPACE" get service "$service" -o jsonpath='{.status.loadBalancer.ingress[0].ip}' 2>/dev/null || true)"
    [[ -n "$ip" ]] && { printf '%s\n' "$ip"; return; }
    sleep 5
  done
  die "the $service load balancer has no external IP yet; run '$0 status' again shortly"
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
  EXPECTED_FINGERPRINT="$EXPECTED_FINGERPRINT" EXPECTED_BOOKS="$EXPECTED_BOOKS" BASE="$base" HEALTH="$health" \
  python3 - <<'PY'
import json, os, urllib.request

health = json.loads(os.environ["HEALTH"])
assert health["artifact_fingerprint"] == os.environ["EXPECTED_FINGERPRINT"], f"wrong model: {health}"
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
print(f"verified: {health['model_version']} | {health['num_books']} books | fingerprint "
      f"{health['artifact_fingerprint'][:12]} | 5 recommendations")
PY
  verify_mcp
  printf '%s/a/?api=1\n' "$base"
}

# The MCP server must answer real tool calls end to end: MCP server -> backend -> served model.
verify_mcp() {
  local base="http://$(external_ip mcp)"
  log "Verifying the MCP server at ${base}/mcp"
  for _ in $(seq 1 30); do
    curl -fsS --max-time 10 "${base}/healthz" >/dev/null 2>&1 && break
    sleep 5
  done
  MCP_URL="${base}/mcp" MODEL_VERSION="$MODEL_VERSION" python3 - <<'PY'
import json, os, urllib.request

def call(tool, arguments):
    request = urllib.request.Request(
        os.environ["MCP_URL"], method="POST",
        headers={"Content-Type": "application/json", "Accept": "application/json, text/event-stream"},
        data=json.dumps({"jsonrpc": "2.0", "id": 1, "method": "tools/call",
                         "params": {"name": tool, "arguments": arguments}}).encode())
    with urllib.request.urlopen(request, timeout=30) as reply:
        result = json.load(reply)["result"]
    assert not result.get("isError"), f"{tool} failed: {result}"
    return result["structuredContent"]

books = call("search_books", {"query": "the", "limit": 4})["result"]
assert len(books) == 4, f"search_books returned {len(books)} books"
ids = [book["book_id"] for book in books]
answer = call("recommend_for_two", {"reader_a": ids[:2], "reader_b": ids[2:], "k": 3})
assert len(answer["picks"]) == 3, f"recommend_for_two returned {len(answer['picks'])} picks"
assert answer["model_version"] == os.environ["MODEL_VERSION"], f"MCP used another model: {answer['model_version']}"
print(f"verified MCP: search_books + recommend_for_two -> 3 picks from {answer['model_version']}")
PY
}

status() {
  connect
  kubectl -n "$NAMESPACE" get deployments,pods,hpa,services -o wide
  printf '\nPublic URL: http://%s/a/?api=1\n' "$(external_ip)"
  printf 'MCP endpoint: http://%s/mcp\n' "$(external_ip mcp)"
}

main() {
  case "${1:-}" in
    cluster) create_cluster ;;
    deploy)
      require git gcloud
      check_model_kind
      local tag backend_image frontend_image mcp_image reader_image=""
      tag="$(release_tag)"
      backend_image="${BACKEND_IMAGE:-$(push_backend "$tag")}"
      frontend_image="${FRONTEND_IMAGE:-$(push_frontend "$tag")}"
      mcp_image="${MCP_IMAGE:-$(push_mcp "$tag")}"
      if two_tower; then reader_image="${READER_IMAGE:-$(push_reader "$tag")}"; fi
      connect
      apply_manifests "$backend_image" "$frontend_image" "$mcp_image" "$reader_image"
      verify ;;
    build)
      require git gcloud
      check_model_kind
      local tag
      tag="$(release_tag)"
      printf 'BACKEND_IMAGE=%s\nFRONTEND_IMAGE=%s\nMCP_IMAGE=%s\n' \
        "$(push_backend "$tag")" "$(push_frontend "$tag")" "$(push_mcp "$tag")"
      if two_tower; then printf 'READER_IMAGE=%s\n' "$(push_reader "$tag")"; fi ;;
    verify) connect; verify ;;
    status) status ;;
    *) sed -n '2,12p' "$0"; exit 2 ;;
  esac
}

main "$@"
