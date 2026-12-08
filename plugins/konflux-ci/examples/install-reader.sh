#!/usr/bin/env bash
set -euo pipefail
: "${NAMESPACE:?build namespace}" "${COMPONENT:?Konflux component}" "${APPLICATION:?Konflux application}" "${PORTAL_NAMESPACE:?RHDH namespace}" "${PORTAL_RELEASE:?RHDH release}" "${IMAGE_REPOSITORY:?internal image repository}"
export CONFORMA_PIPELINE="${CONFORMA_PIPELINE:-${APPLICATION}-validate-provenance}"
here=$(cd "$(dirname "$0")" && pwd)
archive=${1:?frontend package archive}
create_config() {
  local name=$1
  shift
  oc -n "$NAMESPACE" create configmap "$name" "$@" --append-hash --dry-run=client -o yaml | oc -n "$NAMESPACE" apply --server-side --field-manager=konflux-ci-assets -f - -o jsonpath='{.metadata.name}'
}
READER_CONFIG=$(create_config konflux-ci-code --from-file="server.cjs=$here/../reader/server.cjs" --from-file="workflow.cjs=$here/../backend/workflow.cjs")
assets=(--from-file="plugin.tgz=$archive")
if [[ -n ${2:-} ]]; then assets+=(--from-file="approvals.tgz=$2"); fi
PACKAGE_CONFIG=$(create_config konflux-ci-package "${assets[@]}")
export READER_CONFIG PACKAGE_CONFIG
envsubst < "$here/reader.yaml" | oc -n "$NAMESPACE" apply -f -
oc -n "$NAMESPACE" rollout status deploy/konflux-ci-reader --timeout=5m
