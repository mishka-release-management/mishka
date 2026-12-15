# Try Mishka in a sandbox

`mishka-sandbox` is a small, separate tool, kept out of the Mishka CLI so that the CLI stays small. Run it once with `npx github:mishka-release-management/mishka-sandbox` and throw it away. In this guide, `mishka-sandbox` stands for that command, and `mishka` is the Mishka CLI itself.

The sandbox is a small, throwaway GitHub organization with everything a release needs: a meta repo and three service repos, each with its own history, CI, environments and a deploy workflow that deploys to nothing. One command builds it, and the same command with `--reset` puts it back when you are done.

This walkthrough takes you from an empty organization to a closed release. It takes about half an hour, and nothing in it touches anything outside the organization you name.

## What you get

| Repo | What it is | What is waiting to be released |
| --- | --- | --- |
| `demo-meta` | Holds `mishka.yml` and, later, the release issues | Nothing: it is the meta repo |
| `demo-api` | A Node service with database migrations | A new migration on `develop` |
| `demo-web` | A static site with an `.env.example` | A new key in `.env.example` on `develop` |
| `demo-worker` | A Python worker | A hotfix on `main` that `develop` does not have yet |

All four repos are public, so branch rulesets work on a free plan. They carry the topic `mishka-sandbox`, and `demo-meta` also carries `mishka-releases`, so Mishka can find it. The three services have the branches `develop` (the default) and `main`, the environments `uat` and `prod`, a ruleset that protects `main`, and a `deploy.yml` workflow you can run by hand. The command also creates an organization Project called "Mishka sandbox" and puts the seeded pull requests on it.

## 1. Create an organization

GitHub has no API for this, so you do it once, by hand, at <https://github.com/account/organizations/new>. The free plan is enough. Leave the organization empty. You will be its owner, and you will be the person who runs and signs off the release.

## 2. Give your token the scopes it needs

The command needs a token that can create repositories, write workflow files, manage the organization and manage Projects. If you use the GitHub CLI, add the scopes like this:

```bash
gh auth refresh -h github.com -s repo,workflow,admin:org,project
```

The command checks a classic token's scopes before it writes anything, and prints this command with whatever is missing.

## 3. Build the sandbox

Look first at what would happen. A dry run lists every write and makes none:

```bash
mishka-sandbox init <org> --dry-run
```

Then run it for real:

```bash
mishka-sandbox init <org>
```

You should see one line for each thing it did (`created repo demo-api`, `created ruleset on demo-web` and so on), then links to the four repos and the Project, and the next steps.

It is safe to run again. If nothing needs doing, it writes nothing and says the sandbox is up to date. If a branch has moved on from the seeded history, because you started a release, it leaves that branch alone and tells you about `--reset`.

It only changes repos that carry the `mishka-sandbox` topic or that it creates. If your organization already has a repo called `demo-api` without that topic, it stops before writing anything and names the repo.

## 4. Install the App (optional)

The command-line walkthrough below works without the App. If you want the App to take part, install it on the organization. The end of `mishka-sandbox init` prints the link. With `--app <slug>` it prints the link to your own App, and otherwise it prints the installations page of the organization and reminds you that `mishka app create` makes the App. See [Running the Mishka App service](https://github.com/mishka-release-management/mishka/blob/main/docs/app.md).

## 5. Clone the meta repo

```bash
git clone https://github.com/<org>/demo-meta
cd demo-meta
```

Release commands run from a checkout of the meta repo, on its default branch, with no changes of your own.

## 6. Check your setup

```bash
mishka doctor
```

You should see `OK` for every permission on `demo-meta` and the three services. If something says `MISSING`, the line names the repo and the permission.

## 7. Open the release

```bash
mishka open 0.1.0
```

This freezes what is on `develop` in each service, runs the prechecks, and opens a release issue in `demo-meta` with a sub-issue for each service. Open the issue it links. You should see a checklist with three things the prechecks found: the migration in `demo-api`, the new key in `demo-web`, and the hotfix on `demo-worker` that needs to be merged back into `develop`.

## 8. Sign off uat

In the release issue, find the `uat` gate and tick the sign-off box. You are the approver, because the sandbox put your login in `mishka.yml`.

## 9. Refresh

```bash
mishka refresh
```

Refresh reads GitHub again and brings the issue up to date. Your ticked boxes stay ticked. Run it as often as you like: when nothing changed, it writes nothing.

## 10. Deploy to uat

The services deploy to nothing, but the runs are real. In each service repo, open the Actions tab, pick **Deploy**, choose **Run workflow**, set `environment` to `uat` and run it. Or use the GitHub CLI:

```bash
gh workflow run deploy.yml -R <org>/demo-api -f environment=uat
gh workflow run deploy.yml -R <org>/demo-web -f environment=uat
gh workflow run deploy.yml -R <org>/demo-worker -f environment=uat
```

Each run prints the commit it deployed and the environment. To see how a failed deploy looks, run one with `-f fail=true`, then run it again without.

## 11. Sync

```bash
mishka sync
```

Sync records each deploy run on the release issue and ticks the Deploy items. You should see one line for each run, with the commit and `success`.

## 12. Promote to prod

```bash
mishka promote prod
```

Promote moves the release to its next environment once every uat gate has passed. If it says a gate is still open, go back to step 8.

## 13. Sign off and deploy prod

Tick the sign-off box of the `prod` gate in the issue. Then deploy to `prod`, in the order `mishka.yml` gives: `demo-api` first, then `demo-web` and `demo-worker`.

```bash
gh workflow run deploy.yml -R <org>/demo-api -f environment=prod
gh workflow run deploy.yml -R <org>/demo-web -f environment=prod
gh workflow run deploy.yml -R <org>/demo-worker -f environment=prod
```

## 14. Sync again

```bash
mishka sync
```

You should see the three prod runs recorded and the Deploy checklist complete.

## 15. Close the release

```bash
mishka close
```

Close checks that every gate passed and that each service's last deploy to prod is a successful run of the commit in the release, then tags those commits `rel/0.1.0` and closes the issue. Look at the tags in each repo and at the closed issue, which keeps the whole audit log.

## 16. Do it again

Put everything back to the seeded scenario:

```bash
mishka-sandbox init <org> --reset
```

Reset asks you to confirm, or you can pass `--yes`. For every repo it closes open issues and pull requests, deletes the `rel/*` tags and any branch that is not `main` or `develop`, rewinds both branches to the seeded history, and seeds the pull requests again. It never deletes a repository. Use `--dry-run` with it to see the list first.

Then go back to step 7 and open another release.

## If something goes wrong

- **"is not an organization"**: the name is a user account or does not exist. Create the organization first (step 1).
- **"lacks the ... scope"**: run the `gh auth refresh` command the message prints.
- **A repo that is not the sandbox's**: the organization has a repo with one of the sandbox names and no `mishka-sandbox` topic. Rename it, or use another organization.
- **A warning about the Status options of the Project**: GitHub did not accept the change. Add the options Backlog, In progress, Ready for release and Released in the Project's settings by hand. Nothing else depends on it.
