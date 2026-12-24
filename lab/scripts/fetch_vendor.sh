#!/usr/bin/env bash
# Clone the authors' repositories into lab/vendor at the pinned commits.
set -euo pipefail

vendor="$(cd "$(dirname "$0")/.." && pwd)/vendor"
mkdir -p "$vendor"

fetch() {
  local dir="$vendor/$1" repo="$2" commit="$3"
  if [ ! -d "$dir/.git" ]; then
    git clone --quiet "https://github.com/marmotlab/$repo.git" "$dir"
  fi
  git -C "$dir" checkout --quiet --detach "$commit"
  echo "$1: $repo at $(git -C "$dir" rev-parse --short HEAD)"
}

fetch ariadne ARiADNE 8d726ad05e6b0c38672f1679baf7fa2b083a0eb0
fetch large large-scale-DRL-exploration 8aabb0d4cc4f05511183567fd6cef4dd786c5168
# This commit is on the repository's `exploration` branch.
fetch hdplanner HDPlanner_Exp_and_Nav e9bfac287d0d968712bca787b1913ca05775bb05
