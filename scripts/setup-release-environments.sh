#!/usr/bin/env bash
# Creates the two GitHub environments the release workflow publishes from, so that nothing is
# published without the maintainer's approval. Safe to run again: it sets the same values.
#   scripts/setup-release-environments.sh [owner/repo] [reviewer-login]
# Needs gh signed in as a repository admin. See docs/release.md.
set -euo pipefail

repo=${1:-mishka-release-management/mishka}
reviewer=${2:-BlaiseMoses01}
reviewer_id=$(gh api "users/$reviewer" --jq .id)

for env in npm ghcr; do
  # Required reviewer, who may approve runs they started; only deployment branch policies apply.
  gh api --method PUT "repos/$repo/environments/$env" --input - >/dev/null <<JSON
{
  "wait_timer": 0,
  "prevent_self_review": false,
  "reviewers": [{ "type": "User", "id": $reviewer_id }],
  "deployment_branch_policy": { "protected_branches": false, "custom_branch_policies": true }
}
JSON

  existing=$(gh api "repos/$repo/environments/$env/deployment-branch-policies" \
    --jq '.branch_policies[].name')
  for branch in develop main; do
    if ! grep -qx "$branch" <<<"$existing"; then
      gh api --method POST "repos/$repo/environments/$env/deployment-branch-policies" \
        -f name="$branch" -f type=branch >/dev/null
    fi
  done
  echo "$env: $reviewer must approve; deploys only from develop and main."
done
