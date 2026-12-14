# Proposal

Issue: #73

## Why

One organization can run several release trains, each in its own meta repo with any name. The App has to know which installed repos are meta repos, and which open releases a service repo belongs to, from the files alone.

## What Changes

- Add `MetaRepoIndex` in core. For one installation it lists the installed repos, treats each one with a root `mishka.yml` on its default branch as a meta repo, and loads that config. It answers "which meta repos list service repo X". The index is cached in memory and rebuilt on demand.
- Add `releasesForRepo`. It returns the open release of each meta repo that lists a service repo, for handlers such as push (#56) to fan out to.
- The CLI already uses the current clone's `origin` as the meta repo. Add a test that any repo name works.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `app-platform`: adds meta repo discovery.

## Out of scope

- The handlers that use it (#54–#59).

## Impact

- New `packages/core/src/app/meta-repos.ts`, exported from `@mishka/core`, plus a CLI test.
