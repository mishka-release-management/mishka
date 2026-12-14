---
'@mishka-release/app': minor
'@mishka-release/core': minor
---

A push to the source branch of a repo in an open release now refreshes that release, as the bot. A push that changes a `mishka.yml` on a default branch rebuilds the meta repo index.

The App runs hook commands only when `MISHKA_APP_HOOKS=on`; by default they are manual items. When on, they run from a fresh copy of the meta repo at the commit its `mishka.yml` was read from. A hook's environment holds only `PATH`, `HOME`, `LANG`, `TZ`, `MISHKA_HOOK_INPUT` and each `MISHKA_HOOK_ENV_<NAME>` as `<NAME>`. Hooks are not sandboxed: whoever can change a meta repo's default branch can run commands on the server.

In `@mishka-release/core`, `runHook` takes `baseEnv` in place of `process.env`, and hook output that reaches an issue is also redacted of private keys and JWTs.
