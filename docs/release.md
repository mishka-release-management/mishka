# Releasing Mishka

Mishka is published on two channels. The branch picks the channel, and each release is one merge of a "Version Packages" pull request.

| Channel | Branch | npm | App image |
|---|---|---|---|
| Experimental | `develop` | `@mishka-release/*@next`, versions like `0.2.0-next.3` | `ghcr.io/mishka-release-management/mishka-app:next` and `:0.2.0-next.3` |
| Stable | `main` | `@mishka-release/*@latest`, versions like `0.2.0` | `ghcr.io/mishka-release-management/mishka-app:latest` and `:0.2.0` |

The packages are `@mishka-release/core`, `@mishka-release/cli` (the `mishka` command) and `@mishka-release/app`. They are published with [npm trusted publishing](https://docs.npmjs.com/trusted-publishers) and [staged publishing](https://docs.npmjs.com/staged-publishing): the workflow proves who it is with GitHub's OIDC token and uploads each new version as staged with provenance, and nothing goes live until the maintainer approves it on npm. No npm token exists anywhere.

## How a release happens

`.github/workflows/release.yml` runs on every push to `develop` and `main`:

1. **select** works out whether there are changesets to version or packages to publish. It then runs `scripts/release-guard.ts`, which stops the run when the branch and pre mode don't match (see below).
2. **version** opens or updates the "Version Packages" pull request when there are changesets. On `develop` it is called "Version Packages (next)".
3. **publish** runs once that pull request is merged. It builds and runs `changeset publish`, which stages each new version on npm under the dist-tag of the channel, then tags the commit and creates GitHub releases. The versions go live when you approve them on npm (see below). The tags and releases are made at staging, so if you reject a staged version, delete its tag and release too.
4. **image** runs when `@mishka-release/app` was staged. It waits for your approval, then builds the `Dockerfile`, smoke-tests it and pushes the channel tag and the version tag. Approve it after the npm versions are live, so the image never gets ahead of npm.

### The guard

| Branch | `.changeset/pre.json` | Result |
|---|---|---|
| `develop` | pre mode, tag `next` | runs |
| `develop` | missing, or anything else | fails: run `pnpm changeset pre enter next` |
| `main` | missing | runs |
| `main` | pre mode | fails: run `pnpm changeset pre exit` |
| `main` | exit mode, with a version to make | runs; the "Version Packages" pull request deletes `pre.json` |
| `main` | exit mode, and about to publish | fails: merge "Version Packages" first |

## Experimental releases from develop

`develop` stays in changesets pre mode with the tag `next`. Merge feature pull requests with their changesets as usual. The workflow keeps "Version Packages (next)" up to date; merge it whenever you want a new `next` build. Changesets used for `next` versions move to `.changeset/pre/`, so they still make the changelog of the stable release.

## Promoting develop to main

1. Branch from `develop`, for example `release/0.2.0`, and run:

   ```sh
   pnpm changeset pre exit
   ```

2. Commit `.changeset/pre.json`, which is now in exit mode, and open a pull request from that branch into `main`.
3. Once it merges, the workflow on `main` opens "Version Packages". It turns `0.2.0-next.3` into `0.2.0`, writes the changelog from every changeset since the last stable release, and deletes `.changeset/pre.json` and `.changeset/pre/`.
4. Merge "Version Packages", approve the staged versions on npm, then approve the image job. The packages go out under `latest` and the image as `:latest` and `:0.2.0`.
5. Merge `main` back into `develop`, then run `pnpm changeset pre enter next` on `develop` and merge that. Until you do, the workflow on `develop` fails with that command in its message.

## Who can publish

Only the maintainer, and each release needs two approvals from them:

1. **npm (staged publishing).** The publish job uploads the new versions as staged. They stay hidden until you approve them, with 2FA, on npmjs.com: open your avatar, then **Account**, then the **Staged Packages** tab, check the versions and **Approve** each one (npm is rolling out approving several at once). From a terminal, `npm stage list` shows them and `npm stage approve <stage-id>` approves one. You can also download a staged tarball first to look inside it.
2. **The App image.** The image job runs in the `ghcr` GitHub environment and stops with "Review deployments" until you approve it.

The `npm` GitHub environment has no reviewer, so you don't approve the same release twice. It still matters: it accepts only `develop` and `main`, and the trusted publisher on npmjs.com names it, so npm refuses an OIDC token from any job outside it. With "disallow tokens" set, no token can publish either. Even a workflow change that reaches `develop` or `main` can at most stage a version, which stays hidden until you approve it.

## One-time setup

Trusted publishing can only be added to a package that already exists on npm, so each package is published once by hand first. Do these steps in order, on your own machine, after this setup is merged into `develop`.

1. **Create the npm org.** Done: `mishka-release` exists.

2. **Protect the release environments.** With `gh` signed in as a repository admin:

   ```sh
   scripts/setup-release-environments.sh
   ```

   It creates or updates both environments with `develop` and `main` as the only deployment branches, and makes you (`BlaiseMoses01`) the required reviewer of `ghcr`, with self-approval allowed. `npm` gets no reviewer, because npm's staging is that approval. Running it again changes nothing. To do it by hand instead: **Settings**, **Environments**, **New environment**; under **Deployment branches and tags** choose "Selected branches and tags" and add `develop` and `main`; for `ghcr` only, tick **Required reviewers**, add yourself and leave "Prevent self-review" off.

3. **Bootstrap publish.** This publishes a placeholder `0.0.0` of each package, under the `next` tag:

   ```sh
   git switch develop && git pull
   pnpm install && pnpm build
   npm login
   for p in core cli app; do
     pnpm --filter "@mishka-release/$p" publish --tag next --access public --no-provenance --no-git-checks
   done
   ```

   They are published one at a time, because each one may ask you to approve it in the browser. The public registry can take a minute or two to show a new package, so `npm view` may say "Not found" at first.

   npm also points `latest` at `0.0.0`, because it is the only version. That fixes itself with the first stable release. Deprecate the placeholders so nobody installs them by accident:

   ```sh
   for p in core cli app; do
     npm deprecate "@mishka-release/$p@0.0.0" "Placeholder. Install @mishka-release/$p@next."
   done
   ```

4. **Add the trusted publisher.** For each of the three packages, on npmjs.com, open the package, then **Settings**, then **Trusted publishing**, and choose GitHub Actions with:

   | Field | Value |
   |---|---|
   | Organization or user | `mishka-release-management` |
   | Repository | `mishka` |
   | Workflow filename | `release.yml` |
   | Environment | `npm` |

   Under **Allowed actions**, tick only **npm stage publish**, which is the default. The workflow never publishes directly or moves dist-tags: the tag is set when the version is staged. Then, under **Publishing access**, choose "Require two-factor authentication and disallow tokens", so only the workflow and you can publish.

5. **Publish within 2 days.** A new trusted publisher expires if nothing publishes with it within 2 days, and then it can't be used or edited. So add it just before you merge the first "Version Packages (next)" pull request, and merge it the same day. If it expires, delete the trusted publisher, add it again, and publish within 2 days.

6. **Let the workflow create the image, then make it public.** Before the first image push, open the organization's **Settings**, then **Packages**, and under **Package creation** allow members to create public packages. Otherwise ghcr uploads the layers and then answers `error from registry: denied`. If `mishka-app` already exists, open it, then **Package settings**, then **Manage Actions access**, and add the `mishka` repository with the **Write** role instead. After the first push, change the package's visibility to public in the same **Package settings**: it starts private, and nobody can pull it until then. The package is linked to the repository, so find it under **Packages** on the repository's main page; it may not show in the organization's package list.


## When something goes wrong

- **The publish job fails with E403 "OIDC permission denied for this action".** The trusted publisher doesn't allow the action the workflow tried. npm always allows **npm stage publish**, so check that `.changeset/config.json` still has `"stagedPublishing": true`, then rerun the failed job.
- **The image job fails with `error from registry: denied` after pushing layers.** The workflow may not create or write the package. See step 6 of the one-time setup, then rerun the failed job: it reuses the npm result.
- **The publish job passed but nothing is on npm.** The versions are staged. Approve them under **Staged Packages** on npmjs.com.
- **The publish job fails with E404 or ENEEDAUTH.** The trusted publisher doesn't match the run. Check each field above, and that the job ran in the `npm` environment. npm doesn't check the fields when you save them.
- **A package was staged and another wasn't.** Rerun the failed job. `changeset publish` skips versions that are already live or staged; a version it skips because it was staged gets no git tag or GitHub release, and if that is `@mishka-release/app`, the image job doesn't run. Add the tag by hand, or start the workflow again from the **Actions** tab after approving.
- **A bad version was published.** Don't unpublish. Publish a fixed version, and run `npm dist-tag add @mishka-release/<package>@<good version> <next or latest>` if the tag must move back first.
