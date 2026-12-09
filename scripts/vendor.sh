#!/usr/bin/env bash
# Fetch the neutral scorer at a pinned commit. Re-run to update the pin on purpose only.
set -euo pipefail
cd "$(dirname "$0")/.."
SLOPCOP_COMMIT="${SLOPCOP_COMMIT:-e2fab6ce71ac5aef06663205d245a5b7ed96da75}"
mkdir -p vendor
if [ ! -d vendor/design-slop-cop/.git ]; then
  git clone -q https://github.com/AdrianKrebs/design-slop-cop vendor/design-slop-cop
fi
git -C vendor/design-slop-cop fetch -q origin
git -C vendor/design-slop-cop checkout -q "$SLOPCOP_COMMIT"
echo "design-slop-cop pinned at $(git -C vendor/design-slop-cop rev-parse HEAD)"
