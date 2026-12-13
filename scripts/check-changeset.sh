#!/usr/bin/env bash
# Warns, without failing, when package source changed and no changeset was added.
# Usage: check-changeset.sh <base-ref> [head-ref]
set -euo pipefail

base=$1
head=${2:-HEAD}

sources=$(git diff --name-only "$base...$head" -- 'packages/*/src/**')
added=$(git diff --name-only --diff-filter=A "$base...$head" -- '.changeset/*.md' ':!.changeset/README.md')

if [[ -n $sources && -z $added ]]; then
  echo '::warning title=Changeset may be missing::Files under packages/ changed without a changeset. Run "pnpm changeset", or ignore this if nothing user-facing changed.'
else
  echo 'No changeset warning.'
fi
