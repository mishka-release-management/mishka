# Proposal

Issue: #148

## Why

From the #60 review: GitHub doesn't redeliver failed webhook deliveries on its own. A protection-rule request that arrives while the service restarts can leave a deploy job waiting until it times out.

## What Changes

- Each reconcile pass lists workflow runs that are waiting in every release repo of an open release.
- For each one that waits on Mishka's protection rule, it answers with the same decision the webhook handler makes.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `app-webhooks`: reconcile re-answers waiting deploys

## Out of scope

- Redelivering other missed webhooks; reconcile already re-reads state for those.
- Changing the protection decision itself (#58).

## Impact

- `app/reconcile.ts`, `app/handlers/protection.ts` (extract the decision), the runs adapter, and tests. This is bookkeeping the App may do, per question 0 in docs/design/app-auth-open-questions.md.
