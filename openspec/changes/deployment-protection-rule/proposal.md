# Proposal

Issue: #58

## Why

Gates mean little if a deploy job can run anyway. With Mishka as a custom deployment protection rule on a protected environment, GitHub holds each deploy job until Mishka answers. Mishka approves only a manifest SHA for an environment the release has been promoted to.

## What Changes

- Add a `deployment_protection_rule` handler. It finds the open release that lists the repo, checks the deployment's SHA against the manifest and the environment against the release's current environment, and answers GitHub's callback with `approved` or `rejected` and a comment that gives the reason.
- Add a core function `protectionDecision(config, release, { repo, environment, sha, gates })`, kept pure so it's easy to test.

## Capabilities

### New Capabilities

- `app-protection`: how the App answers deployment protection rule requests.

### Modified Capabilities

None.

## Out of scope

- Enabling the rule on each environment, which is an org admin's setting and is documented for #60.
- Command gates run at decision time. Mishka reads the recorded gate state.

## Impact

- New `packages/core/src/release/protection.ts`, `packages/app/src/handlers/protection.ts`, and `main.ts` registration.
