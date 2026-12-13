# Design

## Context

The MVP spec's "Hook contract" section fixes the input and output shapes and the rules: `status` is `pass`, `fail`, `warn` or `manual`; exit code 0 with valid JSON is required, and anything else is `fail` with stderr attached; the default timeout is 120 seconds, set per hook; hooks run in the caller's environment with the caller's credentials. The config already has hook entries: `prechecks: [{ type: "command", run, label, timeout? }]` in `.mishka.yml` (`timeout` in seconds), and command gates with the same fields. #26 gives the `precheck.result` event, whose statuses match the hook contract's. The spec puts the runner under `core/prechecks/`.

## Goals / Non-Goals

**Goals:**

- A contract a hook author can validate against from the published schemas.
- A runner that can't hang, can't be fooled by stray output, and always produces an outcome.

**Non-Goals:**

- The CLI (#34), choosing which hooks to run (#37, #40), gates (#44), checkbox state (#38).

## Decisions

### Contract, in `packages/core/src/prechecks/contract.ts`

- `HookInputV1`: `contract: 1`, `release: { version, id, issue }` (`issue` is the release issue number), `stage: "precheck" | "gate"`, `environment`, `repo: { name, full_name }`, `base` and `head` (full SHAs, using #26's shared `FullSha`), `manifest_rev`, `changed_files: string[]`. All strict objects, as in the MVP spec's example.
- `HookResultV1`: `status: "pass" | "fail" | "warn" | "manual"`, `summary` (non-blank), optional `details` (markdown) and `links` (http or https URLs). Strict, so a typo such as `"sumary"` is invalid output rather than a silent pass.
- `generate-schemas.ts` writes `schemas/hook-input.schema.json` and `schemas/hook-result.schema.json`, and the schema test checks they match, as it does for the others.

### Runner, in `packages/core/src/prechecks/hooks.ts`

`runHook(hook: { run, label, timeout? }, input: HookInput, options?: { cwd?, env? }): Promise<HookOutcome>`

- Validates `input` against `HookInputV1` first; an invalid input is a bug in Mishka and throws.
- Writes the input JSON to a file in a fresh `mkdtemp` directory and sets `MISHKA_HOOK_INPUT` to its path. The directory is removed when the hook finishes, whatever the outcome.
- Spawns `run` through the shell (`shell: true`), because `run` is a command line from the config, such as `./scripts/check-flags.sh --strict`. It runs in `cwd` (default `process.cwd()`), with `process.env` plus `env` plus `MISHKA_HOOK_INPUT`.
- Writes the input JSON to stdin and closes it. A hook that never reads stdin, so the pipe errors with `EPIPE`, is not a failure.
- Collects stdout and stderr, each capped at 1 MiB. Text past the cap is dropped and `truncated` is noted.
- On timeout (`timeout` seconds, default 120) it sends `SIGTERM` to the whole process group (the child is spawned `detached`, so `sleep` under a shell is stopped too), then `SIGKILL` after 2 seconds if it is still running. Outcome: `fail`, summary "timed out after 5s".
- The timeout covers the hook until its shell exits. After that the runner waits at most 1 second for the output to close, then closes its end of the pipes and judges what it read as usual, so a hook that exits 0 and leaves a background process holding stdout still passes. That process is not stopped.
- Exit code other than 0: `fail`, summary "exited with code 3" (or "killed by SIGNAL").
- Exit code 0: stdout is trimmed and must be exactly one JSON value that passes `HookResultV1`. Otherwise `fail`, summary "invalid hook output", with the parse or validation message in `details`.
- `HookOutcome` is the result fields plus `label`, `durationMs`, and `stderr` (attached whenever the outcome is a failure the runner decided, and whenever stderr is not empty).

Windows process-group kill is not handled; the MVP's CI and the demo run on Linux and macOS. The runner notes this in a comment.

### Event and checklist line

- `hookEvent(outcome, { repo, at, actor? }): AuditEvent` returns a `precheck.result` with `check` set to the hook's `label` and `summary` from the outcome.
- `hookChecklistLine(outcome): string` returns one markdown list line. `manual` is `- [ ] **label**: summary` for a person to tick; `pass`, `warn` and `fail` are `- **label**: passed|warning|failed: summary`. #38 will add item markers and keep the box's state across renders; #28's templates place the lines.

### Tests

Hooks in tests are small Node scripts under `packages/core/test/fixtures/hooks/`, run as `node <script>`, so they work on every CI runner without bash. The "Timeout" scenario really waits 5 seconds and has its own 15-second test timeout. The tests of the kill and of a left-behind process take a few seconds; every other test runs in well under a second.

## Risks / Trade-offs

- [`shell: true` runs whatever the config says] → That is the point of a hook, and hooks only ever run in the caller's own environment, from config in repos the caller trusts.
- [A hook that forks a daemon outside its process group survives the kill] → Rare and documented. Mishka stops reading 1 second after the shell exits and moves on.
- [A real 5-second test] → One test. It proves the kill works, which a fake timer can't.
