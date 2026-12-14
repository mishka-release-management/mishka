# Design

## Context

- **Runtime (#57).** `releasesFor`, `load`, `invalidate`, `botLogin` and `keyFor`/`parseKey`.
- **`refreshRelease`.** Takes `{ at, actor?, signal, cwd, bot }`. It runs prechecks through `runRepoHooks`, which accepts a `runHook` override.
- **Central hooks (#125).** Commands come only from the meta repo's `mishka.yml`.
- **Blaise's answer.** He hasn't yet said whether the App runs hooks; my recommendation is that it does, from the meta repo. The `off` switch keeps the other answer one setting away.

## Goals / Non-Goals

**Goals:**

- Only owner-reviewed bytes execute, and the App's private key never reaches a hook.

**Non-Goals:**

- See proposal.

## Decisions

### Push handler, in `handlers/push.ts`

`keyOf` returns:

- For a push to `refs/heads/<branch>` of a service repo: the keys from `releasesFor` where the release's config lists the repo with `source === branch`. Tag pushes and deletions (`deleted: true`) return `[]`.
- For a push to a meta repo's default branch whose commits add, modify or remove `mishka.yml`: `invalidate(installationId)`, then `[]`. Open releases pick up the config on their next event, and reconcile refreshes them hourly.

`handle` calls `load`, then `refreshRelease(..., { at, bot, signal, cwd: workspace.dir, runHook: workspace.runHook })` with no actor. A `null` load is skipped.

### Hook workspace, in `workspace.ts`

`hookWorkspace(client, metaRepo, sha)`:

- Downloads `GET /repos/{meta}/tarball/{sha}`, the commit `load` read the config from. `load` returns that sha.
- Extracts it with the system `tar` into `<tmpdir>/mishka-hooks/<meta>/<sha>`, stripping the top folder and refusing links and paths that leave the folder.
- Caches it by sha and keeps the last 5.

`runHook` wraps core's `runHook` with `env`: `PATH`, `HOME`, `LANG`, `TZ`, `MISHKA_HOOK_INPUT` and any `MISHKA_HOOK_ENV_*` the operator sets (prefix stripped). Nothing else from the process environment is passed. With `MISHKA_APP_HOOKS=off`, `runHook` returns `{ status: 'manual', summary: 'Run "<label>" locally: the App does not run hooks here' }` and nothing is downloaded.

## Risks / Trade-offs

- [Hooks that expected the caller's token] → The operator can pass one through `MISHKA_HOOK_ENV_GH_TOKEN`; it's documented for #60.
- [The container lacks `tar`] → The #60 image includes it, and a missing `tar` fails with a clear error.
