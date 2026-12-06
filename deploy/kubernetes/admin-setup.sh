#!/usr/bin/env bash
# One-time project setup for the Kubernetes deployment. Run by a project owner.
#
#   bash deploy/kubernetes/admin-setup.sh OPERATOR_GOOGLE_EMAIL
#
# It is safe to run again. It:
#   1. enables the Kubernetes Engine and Security Token Service APIs;
#   2. lets OPERATOR create and manage the cluster (roles/container.admin) and run its nodes
#      as the project's default compute service account (roles/iam.serviceAccountUser on it);
#   3. creates a `github-deployer` service account with only what deploy-on-merge needs
#      (roles/container.developer on the project, roles/artifactregistry.writer on the
#      tastebridge-app repository);
#   4. lets GitHub Actions act as that account WITHOUT a stored key (Workload Identity
#      Federation), and only for workflows from the main branch of this repository.
# It removes nothing and changes no existing bindings. Review before running.
set -euo pipefail

OPERATOR="${1:?usage: bash deploy/kubernetes/admin-setup.sh OPERATOR_GOOGLE_EMAIL}"
PROJECT="tastebridge-511403"
REGION="us-central1"
REPOSITORY="cathyliu0510/AC215_TasteBridge"
DEPLOYER="github-deployer"
POOL="github"
PROVIDER="github-actions"

PROJECT_NUMBER="$(gcloud projects describe "$PROJECT" --format='value(projectNumber)')"
COMPUTE_SA="${PROJECT_NUMBER}-compute@developer.gserviceaccount.com"
DEPLOYER_SA="${DEPLOYER}@${PROJECT}.iam.gserviceaccount.com"

echo "==> Enabling APIs"
gcloud services enable container.googleapis.com sts.googleapis.com iamcredentials.googleapis.com \
  --project "$PROJECT"

echo "==> Granting ${OPERATOR} cluster administration"
gcloud projects add-iam-policy-binding "$PROJECT" --condition=None --quiet \
  --member="user:${OPERATOR}" --role="roles/container.admin" >/dev/null
gcloud iam service-accounts add-iam-policy-binding "$COMPUTE_SA" --project "$PROJECT" --quiet \
  --member="user:${OPERATOR}" --role="roles/iam.serviceAccountUser" >/dev/null

echo "==> Deploy-on-merge identity: ${DEPLOYER_SA}"
if ! gcloud iam service-accounts describe "$DEPLOYER_SA" --project "$PROJECT" >/dev/null 2>&1; then
  gcloud iam service-accounts create "$DEPLOYER" --project "$PROJECT" \
    --display-name "GitHub Actions deploy to GKE (main branch only)"
fi
gcloud projects add-iam-policy-binding "$PROJECT" --condition=None --quiet \
  --member="serviceAccount:${DEPLOYER_SA}" --role="roles/container.developer" >/dev/null
gcloud artifacts repositories add-iam-policy-binding tastebridge-app --location "$REGION" \
  --project "$PROJECT" --quiet \
  --member="serviceAccount:${DEPLOYER_SA}" --role="roles/artifactregistry.writer" >/dev/null

echo "==> GitHub OIDC trust (main branch of ${REPOSITORY} only)"
if ! gcloud iam workload-identity-pools describe "$POOL" --location global --project "$PROJECT" >/dev/null 2>&1; then
  gcloud iam workload-identity-pools create "$POOL" --location global --project "$PROJECT" \
    --display-name "GitHub Actions"
fi
if ! gcloud iam workload-identity-pools providers describe "$PROVIDER" --workload-identity-pool "$POOL" \
    --location global --project "$PROJECT" >/dev/null 2>&1; then
  gcloud iam workload-identity-pools providers create-oidc "$PROVIDER" \
    --workload-identity-pool "$POOL" --location global --project "$PROJECT" \
    --issuer-uri "https://token.actions.githubusercontent.com" \
    --attribute-mapping "google.subject=assertion.sub,attribute.repository=assertion.repository,attribute.ref=assertion.ref" \
    --attribute-condition "assertion.repository == '${REPOSITORY}' && assertion.ref == 'refs/heads/main'"
fi
gcloud iam service-accounts add-iam-policy-binding "$DEPLOYER_SA" --project "$PROJECT" --quiet \
  --role "roles/iam.workloadIdentityUser" \
  --member "principalSet://iam.googleapis.com/projects/${PROJECT_NUMBER}/locations/global/workloadIdentityPools/${POOL}/attribute.repository/${REPOSITORY}" >/dev/null

echo
echo "Done. Values for the GitHub workflow (not secrets):"
echo "  workload_identity_provider: projects/${PROJECT_NUMBER}/locations/global/workloadIdentityPools/${POOL}/providers/${PROVIDER}"
echo "  service_account:            ${DEPLOYER_SA}"
