# Design

## Context

- **Runtime (#57).** `releasesFor`, `load`, `invalidate`, `botLogin` and `keyFor`/`parseKey`.
- **`refreshRelease`.** Takes `{ at, actor?, signal, cwd, bot }`. It runs prechecks through `runRepoHooks`, which accepts a `runHook` override.
- **Central hooks (#125).** Commands come only from the meta repo's `mishka.yml`.
- **Blaise's answer.** He hasn't yet said whether the App runs hooks; my recommendation is that it does, from the meta repo. The `off` switch keeps the other answer one setting away.

## Goals / Non-Goals

**Goals:**

- Only owner-reviewed bytes execute, and the App's private key is never handed to a hook.

**Non-Goals:**

- See proposal.

## Decisions

### Push handler, in `handlers/push.ts`

`keyOf` returns:

- For a push to `refs/heads/<branch>` of a service repo: the keys from `releasesFor` where the release's config lists the repo with `source === branch`. Tag pushes and deletions (`deleted: true`) return `[]`.
- A push to a repo's default branch whose commits add, modify or remove the root `mishka.yml` first calls `invalidate(installationId)`. A force push, or a push with as many commits as GitHub will list, counts too, as it may not say. The releases are then looked up as above, because a meta repo can also be a service repo.

`handle` calls `load`, then `refreshRelease(..., { at, bot, signal, runHook: workspace.runHook })` with no actor. A `null` load is skipped.

### Hook workspace, in `workspace.ts`

`load` resolves the head of the meta repo's default branch first, reads `mishka.yml` at that commit and returns it as `sha`. The workspace of one run of one release:

- On the first hook, downloads `GET /repos/{meta}/tarball/{sha}` as a stream with a size limit. The last 5 tarballs are kept in memory, keyed by repo and commit.
- Unpacks it with a size limit, checks every entry (`tar.ts`) and only then hands the same bytes to the system `tar`, which strips the top folder. Only files and folders under one top folder pass: no links, devices, absolute paths, `..` segments or control characters.
- Extracts into a fresh `mkdtemp` folder and removes it when the run ends. A folder cached on disk by commit, as first planned, would let one run's hooks change what the next one executes, let another local user plant files in the shared temp folder, and need care not to evict a folder in use.

`runHook` wraps core's `runHook` with `baseEnv`, which replaces the whole process environment: `PATH`, `HOME`, `LANG`, `TZ` and any `MISHKA_HOOK_ENV_*` the operator sets (prefix stripped), to which core adds `MISHKA_HOOK_INPUT`. A stripped name may not be `PATH`, `HOME`, `LANG`, `TZ` or `MISHKA_*`. What the hook says is scrubbed of those values, the webhook secret and anything shaped like a credential. With `MISHKA_APP_HOOKS=off`, `runHook` returns `{ status: 'manual', summary: 'Run "<label>" locally: the App does not run hooks here' }` and nothing is downloaded. Any value other than `on`, `off` or nothing stops the App at startup.

## Risks / Trade-offs

- [Hooks that expected the caller's token] → The operator can pass one through `MISHKA_HOOK_ENV_GH_TOKEN`; it's documented for #60.
- [The container lacks `tar`] → The #60 image includes it, and a missing `tar` fails with a clear error.
- [This is not a sandbox] → A hook runs as the App's own user, so a hostile one could read the App's key from its parent process. Whoever can change the default branch of a repo with a root `mishka.yml`, in any repo the App is installed on, is trusted with the server. Operators who cannot accept that set `MISHKA_APP_HOOKS=off`; running hooks as another user or in another container is for #60.
