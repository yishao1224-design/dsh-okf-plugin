#!/usr/bin/env bash
# Deploy the team wiki MCP server to Cloud Run, with the Cloud Storage bucket
# it reads and the keyless GitHub Actions sign-in that fills that bucket.
#
#   PROJECT_ID=ai-agentspace-poc HUB_REPO=acme/team-wiki \
#   INVOKERS=group:team-wiki-readers@example.com \
#     deploy/cloudrun-mcp/deploy.sh
#
# Run it from the dsh-okf-plugin checkout after `npm run build`, signed in
# with `gcloud auth login` as someone who can create service accounts,
# buckets, Workload Identity pools and Cloud Run services in the project.
# Safe to run again: existing pieces are kept and the service is redeployed.
#
# Settings (environment variables):
#   PROJECT_ID          GCP project (required)
#   HUB_REPO            the hub repository, owner/name (required)
#   REGION              default europe-west1
#   SERVICE             default team-wiki-mcp
#   BUCKET              default <PROJECT_ID>-team-wiki
#   INVOKERS            comma-separated principals allowed to call it, e.g.
#                       group:team@example.com,user:me@example.com
#   GEMINI_ENTERPRISE   true (default) lets the Gemini Enterprise service agent call it
#   GE_PROJECT_NUMBER   project number of the project that hosts the Gemini
#                       Enterprise app (default: PROJECT_ID's number)
#   GITHUB_OIDC_ISSUER  default https://token.actions.githubusercontent.com
#                       (an enterprise with a custom issuer:
#                       https://token.actions.githubusercontent.com/<enterprise-slug>)
set -euo pipefail

: "${PROJECT_ID:?set PROJECT_ID}"
: "${HUB_REPO:?set HUB_REPO (owner/name of the hub repository)}"
REGION="${REGION:-europe-west1}"
SERVICE="${SERVICE:-team-wiki-mcp}"
BUCKET="${BUCKET:-${PROJECT_ID}-team-wiki}"
INVOKERS="${INVOKERS:-}"
GEMINI_ENTERPRISE="${GEMINI_ENTERPRISE:-true}"
GITHUB_OIDC_ISSUER="${GITHUB_OIDC_ISSUER:-https://token.actions.githubusercontent.com}"
POOL=github-actions
PROVIDER=wiki-hub
RUN_SA="wiki-mcp-run@${PROJECT_ID}.iam.gserviceaccount.com"
SYNC_SA="wiki-sync@${PROJECT_ID}.iam.gserviceaccount.com"

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
plugin="$(cd "$here/../.." && pwd)"
server="$plugin/lib/wiki-mcp.js"
[[ -f "$server" ]] || { echo "deploy: $server is missing; run 'npm run build' first" >&2; exit 2; }

step() { printf '\n== %s\n' "$*"; }
gc() { gcloud --project "$PROJECT_ID" --quiet "$@"; }

PROJECT_NUMBER="$(gcloud projects describe "$PROJECT_ID" --format='value(projectNumber)')"
GE_PROJECT_NUMBER="${GE_PROJECT_NUMBER:-$PROJECT_NUMBER}"

step "Enable APIs"
gc services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com \
  storage.googleapis.com iam.googleapis.com iamcredentials.googleapis.com sts.googleapis.com

step "Bucket gs://$BUCKET"
if ! gc storage buckets describe "gs://$BUCKET" >/dev/null 2>&1; then
  gc storage buckets create "gs://$BUCKET" --location "$REGION" --uniform-bucket-level-access --public-access-prevention
fi
lifecycle="$(mktemp)"
cat > "$lifecycle" <<'JSON'
{"rule": [{"action": {"type": "Delete"}, "condition": {"age": 7, "matchesPrefix": ["snapshots/"]}}]}
JSON
gc storage buckets update "gs://$BUCKET" --lifecycle-file "$lifecycle"
rm -f "$lifecycle"

step "Service accounts"
for sa in wiki-mcp-run wiki-sync; do
  gc iam service-accounts describe "$sa@${PROJECT_ID}.iam.gserviceaccount.com" >/dev/null 2>&1 \
    || gc iam service-accounts create "$sa" --display-name "Team wiki: $sa"
done
gc storage buckets add-iam-policy-binding "gs://$BUCKET" --member "serviceAccount:$RUN_SA" --role roles/storage.objectViewer >/dev/null
gc storage buckets add-iam-policy-binding "gs://$BUCKET" --member "serviceAccount:$SYNC_SA" --role roles/storage.objectUser >/dev/null

step "Workload Identity Federation for $HUB_REPO"
gc iam workload-identity-pools describe "$POOL" --location global >/dev/null 2>&1 \
  || gc iam workload-identity-pools create "$POOL" --location global --display-name "GitHub Actions"
if ! gc iam workload-identity-pools providers describe "$PROVIDER" --location global --workload-identity-pool "$POOL" >/dev/null 2>&1; then
  gc iam workload-identity-pools providers create-oidc "$PROVIDER" --location global --workload-identity-pool "$POOL" \
    --display-name "Team wiki hub" \
    --issuer-uri "$GITHUB_OIDC_ISSUER" \
    --attribute-mapping "google.subject=assertion.sub,attribute.repository=assertion.repository,attribute.ref=assertion.ref" \
    --attribute-condition "assertion.repository == '${HUB_REPO}' && assertion.ref == 'refs/heads/main'"
fi
gc iam service-accounts add-iam-policy-binding "$SYNC_SA" --role roles/iam.workloadIdentityUser \
  --member "principalSet://iam.googleapis.com/projects/${PROJECT_NUMBER}/locations/global/workloadIdentityPools/${POOL}/attribute.repository/${HUB_REPO}" >/dev/null

step "Build and deploy $SERVICE"
build="$(mktemp -d)"
cp "$here/Dockerfile" "$server" "$build/"
gc run deploy "$SERVICE" --source "$build" --region "$REGION" \
  --service-account "$RUN_SA" \
  --no-allow-unauthenticated --ingress all \
  --execution-environment gen2 \
  --clear-volumes --clear-volume-mounts \
  --add-volume "name=wiki,type=cloud-storage,bucket=${BUCKET},readonly=true,mount-options=metadata-cache-ttl-secs=10" \
  --add-volume-mount "volume=wiki,mount-path=/wiki" \
  --cpu 1 --memory 512Mi --concurrency 40 --min-instances 0 --max-instances 3 --timeout 60
rm -rf "$build"

step "Who may call it"
IFS=',' read -r -a members <<< "$INVOKERS"
for member in "${members[@]}"; do
  [[ -n "${member// }" ]] || continue
  gc run services add-iam-policy-binding "$SERVICE" --region "$REGION" --member "${member// }" --role roles/run.invoker >/dev/null
  echo "invoker: ${member// }"
done
if [[ "$GEMINI_ENTERPRISE" == "true" ]]; then
  ge_agent="service-${GE_PROJECT_NUMBER}@gcp-sa-discoveryengine.iam.gserviceaccount.com"
  if gc run services add-iam-policy-binding "$SERVICE" --region "$REGION" --member "serviceAccount:$ge_agent" --role roles/run.invoker >/dev/null 2>&1; then
    echo "invoker: $ge_agent (Gemini Enterprise)"
  else
    echo "warning: could not grant $ge_agent; it exists once Gemini Enterprise (Discovery Engine) is enabled in project $GE_PROJECT_NUMBER. Run this script again then." >&2
  fi
fi

URL="$(gc run services describe "$SERVICE" --region "$REGION" --format 'value(status.url)')"
cat <<OUT

Done. MCP endpoint: ${URL}/mcp

1. In ${HUB_REPO}: copy examples/wiki-sync-to-gcs.yml to .github/workflows/, and set these
   Actions variables (Settings > Secrets and variables > Actions > Variables):
     WIKI_GCP_WIF_PROVIDER = projects/${PROJECT_NUMBER}/locations/global/workloadIdentityPools/${POOL}/providers/${PROVIDER}
     WIKI_GCP_SYNC_SA      = ${SYNC_SA}
     WIKI_GCS_BUCKET       = ${BUCKET}
   Then run the workflow once (Actions > Sync wiki to Cloud Storage > Run workflow).

2. Check:  gcloud run services proxy ${SERVICE} --project ${PROJECT_ID} --region ${REGION} --port 8080
           curl http://localhost:8080/healthz

3. Connect clients: see deploy/cloudrun-mcp/README.md.
OUT
