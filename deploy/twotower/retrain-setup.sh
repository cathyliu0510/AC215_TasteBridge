#!/usr/bin/env bash
# One-time setup for automatic retraining (.github/workflows/retrain.yml). Run by a project owner,
# after deploy/kubernetes/admin-setup.sh (it reuses that script's GitHub Workload Identity pool).
#
#   bash deploy/twotower/retrain-setup.sh
#
# It is safe to run again. It:
#   1. creates a `github-retrainer` service account;
#   2. lets it submit Vertex AI pipeline runs (roles/aiplatform.user on the project);
#   3. lets it start those runs as twotower-trainer, the account the steps already run as
#      (roles/iam.serviceAccountUser on that account only);
#   4. lets it upload the compiled pipeline to gs://tastebridge-twotower/pipeline_root
#      (roles/storage.objectAdmin on that bucket only);
#   5. lets it push the files-only model image that the promote job builds after a published run
#      (roles/artifactregistry.writer on the tastebridge-app repository only);
#   6. lets GitHub Actions act as it without a stored key, through the existing pool that only
#      accepts workflows from the main branch of this repository.
# It removes nothing and changes no existing bindings. Review before running.
set -euo pipefail

PROJECT="tastebridge-511403"
REPOSITORY="cathyliu0510/AC215_TasteBridge"
BUCKET="tastebridge-twotower"
POOL="github"
RETRAINER="github-retrainer"

PROJECT_NUMBER="$(gcloud projects describe "$PROJECT" --format='value(projectNumber)')"
RETRAINER_SA="${RETRAINER}@${PROJECT}.iam.gserviceaccount.com"
TRAINER_SA="twotower-trainer@${PROJECT}.iam.gserviceaccount.com"

if ! gcloud iam workload-identity-pools describe "$POOL" --location global --project "$PROJECT" >/dev/null 2>&1; then
  echo "Workload Identity pool '$POOL' not found: run deploy/kubernetes/admin-setup.sh first." >&2
  exit 1
fi

echo "==> Retraining identity: ${RETRAINER_SA}"
if ! gcloud iam service-accounts describe "$RETRAINER_SA" --project "$PROJECT" >/dev/null 2>&1; then
  gcloud iam service-accounts create "$RETRAINER" --project "$PROJECT" \
    --display-name "GitHub Actions retrain on Vertex AI (main branch only)"
fi

echo "==> Submit Vertex AI pipelines"
gcloud projects add-iam-policy-binding "$PROJECT" --condition=None --quiet \
  --member="serviceAccount:${RETRAINER_SA}" --role="roles/aiplatform.user" >/dev/null

echo "==> Run them as ${TRAINER_SA}"
gcloud iam service-accounts add-iam-policy-binding "$TRAINER_SA" --project "$PROJECT" --quiet \
  --member="serviceAccount:${RETRAINER_SA}" --role="roles/iam.serviceAccountUser" >/dev/null

echo "==> Use gs://${BUCKET} (pipeline_root)"
gcloud storage buckets add-iam-policy-binding "gs://${BUCKET}" --quiet \
  --member="serviceAccount:${RETRAINER_SA}" --role="roles/storage.objectAdmin" >/dev/null

echo "==> Push model images to Artifact Registry (tastebridge-app only)"
gcloud artifacts repositories add-iam-policy-binding tastebridge-app --location us-central1 --project "$PROJECT" \
  --quiet --member="serviceAccount:${RETRAINER_SA}" --role="roles/artifactregistry.writer" >/dev/null

echo "==> GitHub OIDC trust (existing pool: main branch of ${REPOSITORY} only)"
gcloud iam service-accounts add-iam-policy-binding "$RETRAINER_SA" --project "$PROJECT" --quiet \
  --role "roles/iam.workloadIdentityUser" \
  --member "principalSet://iam.googleapis.com/projects/${PROJECT_NUMBER}/locations/global/workloadIdentityPools/${POOL}/attribute.repository/${REPOSITORY}" >/dev/null

echo
echo "Done. retrain.yml signs in as ${RETRAINER_SA}."
