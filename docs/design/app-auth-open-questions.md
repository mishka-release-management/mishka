# App authorization: open questions before the first prod release

Status: open. Blaise decided on 2026-12-14 that the App gets **no write-level actions at first** and that **App hooks stay off**. We talk through the auth levels below before the first release to main.

## What is decided

- **Commands.** Hook commands are defined only in the meta repo's `mishka.yml` (#125).
- **Trust.** Only the bot and `release.owners` are trusted to tick, waive or override (#112).
- **CLI.** Every CLI release command requires a release owner.
- **App hooks.** Off. `MISHKA_APP_HOOKS` must be `on` to run them, and it should not be set until the questions below are settled (#56).
- **Slash commands (#54).** On hold. People can't drive release actions through the App yet. Release actions stay in the CLI, run by owners.

## What the App does in develop today

These handlers are merged into develop, not main. Each writes to GitHub as the bot:

| Handler | Trigger | What it writes |
| --- | --- | --- |
| Push refresh (#56) | Push to a release repo's source branch | Revises the manifest, rewrites sections, posts `manifest.revised` |
| Run sync (#57) | Deploy workflow run completed | Ticks deploy items, posts `deploy.run` / `deploy.mismatch` |
| Gate re-evaluation (#55, building) | A person edits the release issue | Records gates, posts `gate.passed` |
| Protection rule (#58) | A deploy job waits on a protected environment | Approves or rejects the job |
| Reconcile (#59) | Hourly | Whatever the three handlers above would have written |

**Question 0: answered (Blaise, 2026-12-14).** The bookkeeping above is allowed, and Blaise called it essential. The App may refresh, sync, record gates, post audit comments and answer the protection rule. "No write access at first" means the App does not create tags, merge, promote, waive, close, cancel or run hooks. Those stay with owners in the CLI until the questions below are settled.

## Auth levels to decide

1. **Who may trigger release actions through the App?**
   - Write access alone: the issue's original text for #54.
   - Write access plus `release.owners`: my recommendation, matching the CLI.
   - A GitHub team.
2. **Which meta repos may the App act for?** Today, any installed repo with a root `mishka.yml` counts as a meta repo (#73). Choose between an allow-list in the App's environment, a repo topic set by an org owner, or installing on selected repositories only (#145).
3. **Where do owners come from?** Today it's the `release.owners` list in `mishka.yml`, so whoever can merge to the meta repo's default branch controls it. Should branch protection with required review on the meta repo be a documented prerequisite?
4. **Which App permissions are needed?** The manifest requests `contents: write` (tags), `issues: write`, `deployments: write`, `actions: read`, `pull_requests: read` and `metadata: read`, and the organization permission `members: read` (#113), which reads team membership for team approvers. An observe-only first release could drop to read on everything except `deployments`.
5. **Hooks in App mode.** Should they never run, or run in a sandbox (a separate container or job with no App credentials), or run in the service with the secrets filtered (built and off)? The security review found that filtering the environment isn't a sandbox: a hook runs as the App's user.
6. **Manifest provenance.** Refresh can rebuild a missing `manifest.revised` from the editable issue body. Should the App ever do that unattended (#145)?
7. **Edited comments.** Users who can edit the bot's comments can rewrite the record. Should Mishka detect edits to its own comments and flag them (#122)?
8. **Deploy SHA.** The protection rule approves `deployment.sha`. A workflow that checks out another ref bypasses this. Should the docs require deploy workflows to check out `github.sha`, or should doctor lint for it?

## Before the first prod release

- Answer question 0 and questions 1 to 8.
- Then re-plan #54, and harden #145 and #122 to match.
