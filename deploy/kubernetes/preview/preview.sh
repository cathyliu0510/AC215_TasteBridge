#!/usr/bin/env bash
# Stage the two-reader (separate-device) release in its own namespace, behind HTTPS, without
# touching the public demo in the `tastebridge` namespace.
#
#   deploy/kubernetes/preview/preview.sh up       # secret, images, rollout, HTTPS certificate
#   deploy/kubernetes/preview/preview.sh status   # pods, ingress, certificate and URLs
#   deploy/kubernetes/preview/preview.sh down     # delete the preview namespace (and its database)
#
# Uses the same cluster, registry, served model (../model.env) and image build as ../deploy.sh.
# To reuse images that are already pushed, set BACKEND_IMAGE, FRONTEND_IMAGE (and READER_IMAGE
# for a two-tower model, MCP_IMAGE if the base manifests run the MCP server) to digest references.
set -euo pipefail

PROJECT="${PROJECT:-tastebridge-511403}"
REGION="${REGION:-us-central1}"
CLUSTER="${CLUSTER:-tastebridge}"
NAMESPACE="tastebridge-preview"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
KUBE_DIR="$(cd "${HERE}/.." && pwd)"
OVERLAY="${KUBE_DIR}/.overlay-preview"

# The served model, read the same way deploy.sh reads it; environment variables win.
while IFS='=' read -r key value; do
  [[ "$key" =~ ^[A-Z_][A-Z0-9_]*$ ]] || continue
  value="${value%$'\r'}"
  [[ -n "${!key:-}" ]] || printf -v "$key" '%s' "$value"
done < "${KUBE_DIR}/model.env"

log() { printf '\n==> %s\n' "$*" >&2; }
die() { printf 'error: %s\n' "$*" >&2; exit 1; }

two_tower() { [[ "$MODEL_KIND" == twotower ]]; }

# Images this preview needs: the base app, the reader for a two-tower model, and the MCP server
# when the base manifests list it.
needed_images() {
  printf 'BACKEND\nFRONTEND\n'
  two_tower && printf 'READER\n'
  grep -q 'mcp.yaml' "${KUBE_DIR}/manifests/kustomization.yaml" && printf 'MCP\n'
  return 0
}

connect() {
  gcloud container clusters get-credentials "$CLUSTER" --region "$REGION" --project "$PROJECT" >/dev/null
}

# The database password is generated here and only ever stored in the cluster Secret.
ensure_secret() {
  kubectl get namespace "$NAMESPACE" >/dev/null 2>&1 || kubectl create namespace "$NAMESPACE" >/dev/null
  if kubectl -n "$NAMESPACE" get secret session-db >/dev/null 2>&1; then
    log "Secret session-db already exists"
    return
  fi
  log "Creating the session-db Secret with a generated password"
  local env_file
  env_file="$(mktemp)"
  chmod 600 "$env_file"
  python3 - "$env_file" <<'PY'
import secrets, sys
password = secrets.token_urlsafe(32)
with open(sys.argv[1], "w") as out:
    out.write(f"password={password}\n")
    out.write(f"url=postgresql://tastebridge:{password}@postgres:5432/tastebridge\n")
PY
  kubectl -n "$NAMESPACE" create secret generic session-db --from-env-file="$env_file" >/dev/null
  rm -f "$env_file"
}

# Reuse images given in the environment; otherwise build them all with deploy.sh.
images() {
  local name var missing=0 built
  for name in $(needed_images); do
    var="${name}_IMAGE"
    [[ -n "${!var:-}" ]] || missing=1
  done
  if (( missing )); then
    log "Building the images from this checkout"
    built="$("${KUBE_DIR}/deploy.sh" build)"
    for name in $(needed_images); do
      var="${name}_IMAGE"
      printf -v "$var" '%s' "$(sed -n "s/^${var}=//p" <<<"$built")"
    done
  fi
  for name in $(needed_images); do
    var="${name}_IMAGE"
    [[ "${!var}" == *@sha256:* ]] || die "${var} must be pinned by digest: ${!var}"
  done
}

write_overlay() {
  local name var ref
  mkdir -p "$OVERLAY"
  rm -f "${OVERLAY}/reader.yaml"
  # kustomize loads single files only from inside the overlay, so the reader manifest is copied in.
  two_tower && cp "${KUBE_DIR}/manifests/reader.yaml" "${OVERLAY}/reader.yaml"
  {
    printf 'apiVersion: kustomize.config.k8s.io/v1beta1\nkind: Kustomization\n'
    printf 'namespace: %s\n' "$NAMESPACE"
    printf 'resources:\n  - ../preview\n'
    two_tower && printf '  - reader.yaml\n'
    printf 'images:\n'
    for name in $(needed_images); do
      var="${name}_IMAGE"
      ref="${!var}"
      printf '  - name: %s\n    newName: %s\n    digest: %s\n' \
        "$(tr '[:upper:]' '[:lower:]' <<<"$name")" "${ref%@*}" "${ref#*@}"
    done
    if two_tower; then
      printf 'patches:\n  - target: {kind: Deployment, name: backend}\n'
      printf '    patch: |-\n      - op: add\n        path: /spec/template/spec/containers/0/env/-\n'
      printf '        value: {name: READER_URL, value: "http://reader:9100"}\n'
    fi
  } > "${OVERLAY}/kustomization.yaml"
}

apply() {
  write_overlay
  log "Applying the preview (${MODEL_VERSION})"
  kubectl apply -k "$OVERLAY" >&2
  kubectl -n "$NAMESPACE" rollout status statefulset/postgres --timeout 600s >&2
  if two_tower; then
    kubectl -n "$NAMESPACE" rollout status deployment/reader --timeout 600s >&2
  fi
  kubectl -n "$NAMESPACE" rollout status deployment/backend --timeout 600s >&2
  kubectl -n "$NAMESPACE" rollout status deployment/frontend --timeout 600s >&2
}

ingress_ip() {
  local ip=""
  for _ in $(seq 1 90); do
    ip="$(kubectl -n "$NAMESPACE" get ingress frontend -o jsonpath='{.status.loadBalancer.ingress[0].ip}' 2>/dev/null || true)"
    [[ -n "$ip" ]] && { printf '%s\n' "$ip"; return; }
    sleep 10
  done
  die "the HTTPS load balancer has no IP yet; run '$0 status' later"
}

certificate() {
  local ip="$1" host
  host="${ip//./-}.sslip.io"
  log "Requesting a Google-managed certificate for ${host}"
  kubectl -n "$NAMESPACE" apply -f - >&2 <<EOF
apiVersion: networking.gke.io/v1
kind: ManagedCertificate
metadata:
  name: preview-cert
spec:
  domains: ["${host}"]
EOF
  kubectl -n "$NAMESPACE" annotate ingress frontend --overwrite \
    networking.gke.io/managed-certificates=preview-cert >&2
  printf '%s\n' "$host"
}

status() {
  kubectl -n "$NAMESPACE" get pods,svc,ingress,managedcertificate -o wide
  local ip host health
  ip="$(kubectl -n "$NAMESPACE" get ingress frontend -o jsonpath='{.status.loadBalancer.ingress[0].ip}' 2>/dev/null || true)"
  [[ -n "$ip" ]] || return 0
  host="${ip//./-}.sslip.io"
  printf '\nPreview (HTTPS once the certificate is Active): https://%s/a/?api=1\n' "$host"
  if health="$(curl -fsS --max-time 10 "https://${host}/api/health" 2>/dev/null)"; then
    printf 'health: %s\nready:  %s\n' "$health" "$(curl -fsS --max-time 10 "https://${host}/api/ready")"
    [[ "$health" == *"$EXPECTED_FINGERPRINT"* ]] || die "preview is not serving the model in model.env"
  else
    printf 'HTTPS is not answering yet (certificates usually take 15-60 minutes).\n'
  fi
}

main() {
  case "${1:-}" in
    up)
      connect; ensure_secret; images; apply
      certificate "$(ingress_ip)" >/dev/null
      status ;;
    status) connect; status ;;
    down) connect; kubectl delete namespace "$NAMESPACE" --wait=false ;;
    *) sed -n '2,11p' "$0"; exit 2 ;;
  esac
}

main "$@"
