# Design

## Context

What's already in develop:

- `findOpenRelease` (#49) and `requireOwner`, `trustFrom` and trusted `readIssueEvents` (#112).
- `evaluateGates` (#44, extended in #112). It takes `{ event, author }[]`, the trust, `tickerOf` from `tickersFromEditHistory`, and `runCommandGate`, and returns gate states plus the `gate.passed` and `signoff.ignored` events to post.
- `buildGatesView` and the `gates:<env>` section (#44).
- `updateIssueGuarded` (#41) and `rerenderSection` (#38), which keeps ticks.
- `runHook` with stage `gate` (#33).
- `mishka open` (#37), which writes only the first environment's gates section and every Deploy environment.
- Sub-issues are found by title, "Release <version>: Deploy", under the parent.

## Goals / Non-Goals

**Goals:**

- One evaluation path for promote, status and (later) the protection rule.

**Non-Goals:**

- See proposal.

## Decisions

### Locked environments, in `render/deploy-checklist.ts`

`DeployView` environments gain `locked: boolean`: true for every environment after `manifest.env` in config order. The template renders a locked environment as its heading plus "_Unlocks when the <previous> gates pass._" with no steps. `open` needs no change, because the manifest starts at the first environment.

### Promote, in `release/promote.ts`

`promoteRelease(client, config, release, { to, at, actor, cwd, signal })`:

1. `to` must be the environment right after `manifest.env`. Otherwise throw a `UsageError` naming the next one, or saying the release is already in the last environment.
2. Read trusted events and the edit-history tickers, and evaluate the current environment's gates. Command gates run through `runHook` (stage `gate`, with the gate's contract input: environment, the manifest SHAs, release info).
3. If any gate is `open`, throw `GatesOpenError` listing each one: ID, type, summary and owners (approvers for sign-off, the label for command gates). Exit 1. Nothing is written.
4. Otherwise `updateIssueGuarded` on the parent. The change sets `manifest.env = to`, rewrites the current environment's gates section with the results, and writes `gates:<to>` (fresh, nothing evaluated). It returns the evaluator's `gate.passed` events (only gates without one in this revision) and any `signoff.ignored`. Because the change re-evaluates sign-off state from the fresh body on each attempt, a guard retry can't promote past a box that was unticked meanwhile. Command gates aren't rerun on retry; their results from step 2 are reused.
5. Re-render the Deploy sub-issue with `rerenderSection` for the `to` environment, now unlocked, through `updateIssueGuarded`. Post a `checklist.changed` if any ticks were lost.

### Waive, in `release/waive.ts`

`waiveGate(client, config, release, { gate, reason, environment?, at, actor })`:

- `reason` is required and non-blank (the CLI checks it first and asks for `--reason`). The environment defaults to `manifest.env`, and `gate` must be one of its gate IDs. Otherwise it's a usage error listing them.
- The actor must be a release owner. The CLI's `requireOwner` already ensures this in self-managed mode. The function checks it again, since the App will call it with the commenter as actor.
- `updateIssueGuarded`: re-render that environment's gates section, showing the gate as waived with its reason, and post `gate.waived { gate, environment, reason, actor }`.
- Waiving a gate that's already waived or passed is a usage error, exit 1.

### CLI

- `mishka promote <env> [--json]`: `requireOwner`, then promote. It prints the gates and the Deploy link. On Ctrl-C a running gate hook is stopped and the command exits 130.
- `mishka waive <gate> --reason <text> [--env <env>] [--json]`.

## Risks / Trade-offs

- [Command gates run on each promote] → Intended: they check external state such as a change request now.
- [Two owners promote at once] → The edit guard makes the second one fail and re-evaluate. If the first already promoted, the second's "next environment" check fails clearly.
