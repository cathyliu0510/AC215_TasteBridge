#!/usr/bin/env bash
# Manual GKE release. See README.md for the database, domain, static IP and access setup.
set -euo pipefail
umask 077

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "${HERE}/../.." && pwd)"
NAMESPACE=tastebridge
EXPECTED_FINGERPRINT="${EXPECTED_FINGERPRINT:-cb4457b668e3561692d557a44a54378966fc400719120162c2838a76258e0164}"
EXPECTED_BOOKS="${EXPECTED_BOOKS:-5000}"
ROLLOUT_TIMEOUT="${ROLLOUT_TIMEOUT:-15m}"
CERT_TIMEOUT="${CERT_TIMEOUT:-90m}"
WORK="$(mktemp -d)"
trap 'rm -rf -- "$WORK"' EXIT
# Both gcloud create-auto and get-credentials can switch current-context.
export KUBECONFIG="${WORK}/kubeconfig"

log() { printf '%s\n' "$*" >&2; }
die() { log "$*"; exit 1; }
require() { local t; for t in "$@"; do command -v "$t" >/dev/null || die "Missing command: $t"; done; }
config() { python3 "${HERE}/render.py" "$@"; }

target() {
  : "${PROJECT:?Set PROJECT to the intended GCP project ID}"
  : "${REGION:?Set REGION to the cluster region}"
  : "${CLUSTER:?Set CLUSTER to the intended GKE cluster}"
  CONTEXT="gke_${PROJECT}_${REGION}_${CLUSTER}"
}

public_config() {
  require python3 kubectl
  PUBLIC_ORIGIN="$(config check-target --public-origin "${PUBLIC_ORIGIN:?Set PUBLIC_ORIGIN to the public HTTPS origin}" \
    --ip-name "${GKE_STATIC_IP_NAME:?Set GKE_STATIC_IP_NAME to the reserved global IPv4 address name}")"
  if [[ -n "${BACKEND_IMAGE:-}" ]]; then config check-image "$BACKEND_IMAGE"; fi
  if [[ -n "${FRONTEND_IMAGE:-}" ]]; then config check-image "$FRONTEND_IMAGE"; fi
}

connect() {
  require gcloud kubectl gke-gcloud-auth-plugin
  target
  gcloud container clusters get-credentials "$CLUSTER" --region "$REGION" --project "$PROJECT" >&2
  local actual
  actual="$(kubectl --kubeconfig "$KUBECONFIG" config current-context)"
  [[ "$actual" == "$CONTEXT" ]] || die "Unexpected Kubernetes context; expected $CONTEXT"
  log "Target: $CONTEXT / $NAMESPACE"
}

kube() { kubectl --kubeconfig "$KUBECONFIG" --context "$CONTEXT" --namespace "$NAMESPACE" "$@"; }

create_cluster() {
  require gcloud
  target
  local existing
  existing="$(gcloud container clusters list --project "$PROJECT" --region "$REGION" \
    --filter="name=$CLUSTER" --format='value(name)')"
  if [[ "$existing" == "$CLUSTER" ]]; then
    log "Cluster $CLUSTER already exists in $REGION"
  else
    gcloud container clusters create-auto "$CLUSTER" --region "$REGION" --project "$PROJECT"
  fi
}

address() {
  gcloud compute addresses describe "$GKE_STATIC_IP_NAME" --global --project "$PROJECT" --format=json | config address
}

prerequisites() {
  local domains
  ADDRESS="$(address)"
  # Only the nonsecret resourceVersion leaves this pipe. A rotation then rolls backend pods.
  SECRET_VERSION="$(kube get secret tastebridge-session-database --output=json | config secret-version)"
  domains="$(kube get managedcertificate tastebridge --ignore-not-found -o 'jsonpath={.spec.domains[*]}')"
  if [[ -n "$domains" && "$domains" != "${PUBLIC_ORIGIN#https://}" ]]; then
    die "Existing managed certificate covers $domains. Stage the certificate migration before changing the public domain."
  fi
  log "Database Secret configured. The public DNS name must resolve to $ADDRESS."
}

prepare_builder() {
  require python3 git docker docker-credential-gcloud
  : "${PROJECT:?Set PROJECT to the Artifact Registry project ID}"
  : "${REGION:?Set REGION to the Artifact Registry region}"
  REGISTRY="${REGION}-docker.pkg.dev/${PROJECT}/tastebridge-app"
  MODEL_IMAGE="${MODEL_IMAGE:-${REGISTRY}/backend@sha256:ac3cf6866345d7f195dc8a690054837185de06abe73ee68b60198af6c9737d0a}"
  config check-image "$MODEL_IMAGE"
  BUILD_ENDPOINT="${DOCKER_HOST:-$(docker context inspect --format '{{.Endpoints.docker.Host}}')}"
  mkdir -p "${WORK}/docker"
  if [[ -d "${HOME}/.docker/cli-plugins" ]]; then
    ln -s "${HOME}/.docker/cli-plugins" "${WORK}/docker/cli-plugins"
  fi
  python3 - "$REGISTRY" "$MODEL_IMAGE" > "${WORK}/docker/config.json" <<'PY'
import json, sys
hosts = {ref.split("/", 1)[0] for ref in sys.argv[1:]}
print(json.dumps({
    "credHelpers": {host: "gcloud" for host in hosts if host.endswith((".pkg.dev", ".gcr.io")) or host == "gcr.io"},
    "cliPluginsExtraDirs": ["/opt/homebrew/lib/docker/cli-plugins", "/usr/local/lib/docker/cli-plugins",
                          "/usr/libexec/docker/cli-plugins"],
}))
PY
  [[ "$(docker_cmd buildx inspect default --format '{{.Driver}}')" == docker ]] || die "Use a local Docker buildx docker driver"
  TAG="$(git -C "$ROOT" rev-parse --short=12 HEAD)"
  if [[ -n "$(git -C "$ROOT" status --porcelain -- frontend/prototype src/backend deploy/kubernetes)" ]]; then
    TAG="${TAG}-dirty"
    log "Building from a modified checkout (tag $TAG)."
  fi
}

docker_cmd() { DOCKER_CONTEXT='' DOCKER_HOST="$BUILD_ENDPOINT" DOCKER_CONFIG="${WORK}/docker" docker "$@"; }

push_backend() {
  local base="tastebridge-backend-base:${TAG}"
  docker_cmd buildx build --builder default --platform linux/amd64 --load --tag "$base" "${ROOT}/src/backend" >&2
  docker_cmd buildx build --builder default --platform linux/amd64 --push --tag "${REGISTRY}/backend:${TAG}" \
    --build-arg "BASE_IMAGE=${base}" --build-arg "MODEL_IMAGE=${MODEL_IMAGE}" --file "${HERE}/Dockerfile.backend" \
    --metadata-file "${WORK}/backend.json" "$HERE" >&2
  BACKEND_IMAGE="$(config built-image "${REGISTRY}/backend" "${WORK}/backend.json")"
}

push_frontend() {
  docker_cmd buildx build --builder default --platform linux/amd64 --push --tag "${REGISTRY}/frontend:${TAG}" \
    --metadata-file "${WORK}/frontend.json" "${ROOT}/frontend/prototype" >&2
  FRONTEND_IMAGE="$(config built-image "${REGISTRY}/frontend" "${WORK}/frontend.json")"
}

build_missing_images() {
  if [[ -z "${BACKEND_IMAGE:-}" || -z "${FRONTEND_IMAGE:-}" ]]; then
    prepare_builder
    if [[ -z "${BACKEND_IMAGE:-}" ]]; then push_backend; fi
    if [[ -z "${FRONTEND_IMAGE:-}" ]]; then push_frontend; fi
  fi
}

render() {
  config render --public-origin "$PUBLIC_ORIGIN" --ip-name "$GKE_STATIC_IP_NAME" \
    --backend-image "${BACKEND_IMAGE:?Set BACKEND_IMAGE to the backend digest reference}" \
    --frontend-image "${FRONTEND_IMAGE:?Set FRONTEND_IMAGE to the frontend digest reference}" \
    --secret-version "${SECRET_VERSION:-}"
}

admission_check() {
  render > "${WORK}/release.yaml"
  kube apply --dry-run=server --validate=strict -f "${WORK}/release.yaml" >&2
}

verify() {
  local actual_ip
  kube rollout status deployment/backend --timeout="$ROLLOUT_TIMEOUT" >&2
  kube rollout status deployment/frontend --timeout="$ROLLOUT_TIMEOUT" >&2
  log "Waiting for the Google-managed certificate. If DNS is still propagating, run verify again later."
  kube wait --for='jsonpath={.status.certificateStatus}=Active' managedcertificate/tastebridge --timeout="$CERT_TIMEOUT" >&2
  actual_ip="$(kube get ingress tastebridge -o 'jsonpath={.status.loadBalancer.ingress[0].ip}')"
  [[ "$actual_ip" == "$ADDRESS" ]] || die "The Ingress has not acquired reserved address $ADDRESS. Check deploy.sh status."
  python3 "${HERE}/verify.py" --public-origin "$PUBLIC_ORIGIN" --expected-ip "$ADDRESS" \
    --fingerprint "$EXPECTED_FINGERPRINT" --books "$EXPECTED_BOOKS"
}

usage() {
  cat <<'USAGE'
deploy.sh render     Offline render with PUBLIC_ORIGIN, GKE_STATIC_IP_NAME, BACKEND_IMAGE and FRONTEND_IMAGE
deploy.sh preflight  Read the target's Secret and reserved address; server-dry-run if both image digests are set
deploy.sh build      Build and push linux/amd64 app images; print the digests produced by these builds
deploy.sh deploy     Check prerequisites, build missing images, server-dry-run, apply, wait and verify
deploy.sh verify     Check the HTTPS desk, model and one new, expiring two-reader pair
deploy.sh status     Show Deployments, pods, autoscalers, frontend Ingress and managed certificate
deploy.sh cluster    Create a billable Autopilot cluster only if the specified cluster does not exist
USAGE
}

case "${1:-}" in
  render) public_config; render ;;
  preflight)
    public_config; connect; prerequisites
    if [[ -n "${BACKEND_IMAGE:-}" && -n "${FRONTEND_IMAGE:-}" ]]; then
      admission_check
    else
      log "Set both image digests to also check server admission for this release."
    fi ;;
  build)
    prepare_builder
    push_backend
    push_frontend
    printf 'BACKEND_IMAGE=%s\nFRONTEND_IMAGE=%s\n' "$BACKEND_IMAGE" "$FRONTEND_IMAGE" ;;
  deploy)
    public_config; connect; prerequisites
    build_missing_images
    admission_check
    # The new UI needs the new session response contract. Keep the old frontend
    # serving while the new API/model/DB are starting, including during upgrades.
    kube apply -l app.kubernetes.io/name=backend -f "${WORK}/release.yaml" >&2
    kube rollout status deployment/backend --timeout="$ROLLOUT_TIMEOUT" >&2
    kube apply -f "${WORK}/release.yaml" >&2
    verify ;;
  verify) public_config; connect; ADDRESS="$(address)"; verify ;;
  status)
    connect
    kube get deployments,pods,hpa,services,ingress,managedcertificates -o wide ;;
  cluster) create_cluster ;;
  --help|-h|help) usage ;;
  *) usage >&2; exit 2 ;;
esac
