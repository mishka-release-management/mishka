# Design

## Context

#33 gives `runHook(hook, input, options)`, `HookInputV1`, `HookResultV1` and the outcome rules, and spawns hooks detached in their own process group, so Ctrl-C doesn't reach them (noted on this issue). Hooks live in `.mishka.yml` as `prechecks: [{ type: "command", run, label, timeout? }]` and in `mishka.yml` as command gates `{ type: "command", id?, run, label, timeout? }`. Neither precheck has an `id`.

## Goals / Non-Goals

**Goals:**

- Run exactly what a release would run, with the same runner and the same validation.
- Useful with no flags inside a service repo checkout.

**Non-Goals:**

- Config schema changes, release runs (see proposal).

## Decisions

### Naming a hook

A hook's name is its gate `id` when it has one, otherwise its label in kebab case: lower case, with each run of characters other than letters and digits turned into one `-`, trimmed. "Feature flags configured" becomes `feature-flags-configured`. The command reads `.mishka.yml` and `mishka.yml` from the current directory, whichever exist, through the local reader. Precheck hooks get `stage: "precheck"`; gate hooks get `stage: "gate"`. If no hook matches, or two do, it exits 1 and lists every name it found with its file.

### Sample input, in `packages/core/src/prechecks/sample.ts`

`sampleHookInput({ cwd, stage, environment? }, git)` builds a `HookInput`:

- `release`: version `0.0.0-test`, id `rel/0.0.0-test`, issue `1`.
- `environment`: the given one, else the first in `mishka.yml` when it is there, else `test`.
- `repo`: `name` and `full_name` from the `origin` remote (#21's `originRepo`). Falls back to the directory name and `local/<dir>`.
- `base` and `head`: `git rev-parse HEAD~1` and `HEAD`. In a repo with one commit, both are `HEAD`. Outside git, two fixed placeholder SHAs.
- `manifest_rev`: `1`. `changed_files`: `git diff --name-only base head`.

Git runs through the same injectable runner #21 uses, so tests need no real repo. `--environment <name>` overrides the environment.

### Recorded input

`--input <file>` reads the file, parses it as JSON and checks it against `HookInputV1`. If it fails, the command exits 1 with the zod message and the hook never runs. If it passes, `runHook` gets `inputText` set to the file's original text, and sends those exact bytes on stdin and in `MISHKA_HOOK_INPUT`.

### Runner additions in `@mishka/core`

- `inputText?: string`: validated by the caller, sent verbatim. When absent, the runner serialises `input` as before.
- `signal?: AbortSignal`: when aborted, the runner sends `SIGTERM` to the process group, then `SIGKILL` after the usual grace. The outcome is `fail` with "stopped". The CLI wires `SIGINT` and `SIGTERM` to an `AbortController`, and exits 130 once the hook has stopped.

### Output

Lines output:

```text
Input: (the JSON sent, pretty-printed)
Result: pass — 3 flags defined       (✓ matches the hook-result schema)
stderr: …                             (only when there is any)
Took 0.4s
```

When the output is invalid it says `✗ invalid hook output: <details>`. `--json` prints `{ input, outcome, valid }`.

### Exit codes

0 when the hook's output is a valid result, even `fail`: the command tests the contract, not the check. 1 for invalid output, a non-zero exit, a timeout, an unknown hook or a bad `--input`. 130 after Ctrl-C.

## Risks / Trade-offs

- [Two hooks with the same label] → Reported as ambiguous with both files listed; the author renames one.
- [Kebab-case names can change when a label is reworded] → It's a local debugging tool, so a changed name costs nothing.
