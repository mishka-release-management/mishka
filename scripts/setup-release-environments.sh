#!/usr/bin/env bash
# Creates the two GitHub environments the release workflow publishes from. Both accept only develop
# and main. "ghcr" also waits for the maintainer's approval; "npm" does not, because npm holds every
# version as staged until the maintainer approves it there. Safe to run again: it sets the same values.
#   scripts/setup-release-environments.sh [owner/repo] [reviewer-login]
# Needs gh signed in as a repository admin. See docs/release.md.
set -euo pipefail

repo=${1:-mishka-release-management/mishka}
reviewer=${2:-BlaiseMoses01}
reviewer_id=$(gh api "users/$reviewer" --jq .id)

for env in npm ghcr; do
  # ghcr: required reviewer, who may approve runs they started. npm: none, npm's staging approves.
  if [[ $env == ghcr ]]; then
    reviewers="[{ \"type\": \"User\", \"id\": $reviewer_id }]"
  else
    reviewers=null # null clears a reviewer set by an earlier run
  fi
  gh api --method PUT "repos/$repo/environments/$env" --input - >/dev/null <<JSON
{
  "wait_timer": 0,
  "prevent_self_review": false,
  "reviewers": $reviewers,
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
  if [[ $env == ghcr ]]; then
    echo "$env: $reviewer must approve; deploys only from develop and main."
  else
    echo "$env: no reviewer (npm staging is the approval); deploys only from develop and main."
  fi
done
