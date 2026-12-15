/** The GitHub Actions workflows of the sandbox. They use no action but checkout, pinned. */
export const CHECKOUT = 'actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1';

/**
 * Deploys to nothing. The job's environment makes GitHub record a deployment, which is what
 * `mishka sync` reads. It fails on purpose when `fail` is "true".
 */
export const DEPLOY_WORKFLOW = `name: Deploy

on:
  workflow_dispatch:
    inputs:
      environment:
        description: Environment to deploy to
        required: true
        type: string
      fail:
        description: Fail on purpose, to try a failed deploy
        required: false
        default: 'false'
        type: string

permissions:
  contents: read

jobs:
  deploy:
    runs-on: ubuntu-latest
    environment: \${{ inputs.environment }}
    steps:
      - name: Deploy to nothing
        env:
          DEPLOY_ENVIRONMENT: \${{ inputs.environment }}
          DEPLOY_FAIL: \${{ inputs.fail }}
        run: |
          echo "Deploying $GITHUB_SHA to $DEPLOY_ENVIRONMENT"
          if [ "$DEPLOY_FAIL" = "true" ]; then
            echo "fail is true, so this deploy fails on purpose"
            exit 1
          fi
`;

/** A CI workflow that runs `steps` after checkout, on pushes and pull requests. */
export function ciWorkflow(steps: string): string {
  return `name: CI

on:
  push:
  pull_request:

permissions:
  contents: read

jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: ${CHECKOUT}
${steps}`;
}
