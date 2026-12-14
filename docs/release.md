# Releasing Mishka

Mishka is published on two channels. The branch picks the channel, and each release is one merge of a "Version Packages" pull request.

| Channel | Branch | npm | App image |
|---|---|---|---|
| Experimental | `develop` | `@mishka-release/*@next`, versions like `0.2.0-next.3` | `ghcr.io/mishka-release-management/mishka-app:next` and `:0.2.0-next.3` |
| Stable | `main` | `@mishka-release/*@latest`, versions like `0.2.0` | `ghcr.io/mishka-release-management/mishka-app:latest` and `:0.2.0` |

The packages are `@mishka-release/core`, `@mishka-release/cli` (the `mishka` command) and `@mishka-release/app`. They are published with [npm trusted publishing](https://docs.npmjs.com/trusted-publishers): the workflow proves who it is with GitHub's OIDC token, npm attaches provenance, and no npm token exists anywhere.

## How a release happens

`.github/workflows/release.yml` runs on every push to `develop` and `main`:

1. **select** works out whether there are changesets to version or packages to publish. It then runs `scripts/release-guard.ts`, which stops the run when the branch and pre mode don't match (see below).
2. **version** opens or updates the "Version Packages" pull request when there are changesets. On `develop` it is called "Version Packages (next)".
3. **publish** runs once that pull request is merged. It builds and runs `changeset publish`, which publishes each new version under the dist-tag of the channel, then tags the commit and creates GitHub releases.
4. **image** runs when `@mishka-release/app` was published. It builds the `Dockerfile`, smoke-tests it and pushes the channel tag and the version tag.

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
4. Merge "Version Packages". The packages are published under `latest` and the image as `:latest` and `:0.2.0`.
5. Merge `main` back into `develop`, then run `pnpm changeset pre enter next` on `develop` and merge that. Until you do, the workflow on `develop` fails with that command in its message.

## One-time setup

Trusted publishing can only be added to a package that already exists on npm, so each package is published once by hand first. Do these steps in order, on your own machine, after this setup is merged into `develop`.

1. **Create the npm org.** Done: `mishka-release` exists.

2. **Bootstrap publish.** This publishes a placeholder `0.0.0` of each package, under the `next` tag:

   ```sh
   git switch develop && git pull
   pnpm install && pnpm build
   npm login
   pnpm -r publish --tag next --access public --no-provenance --no-git-checks
   ```

   npm also points `latest` at `0.0.0`, because it is the only version. That fixes itself with the first stable release. Deprecate the placeholders so nobody installs them by accident:

   ```sh
   for p in core cli app; do
     npm deprecate "@mishka-release/$p@0.0.0" "Placeholder. Install @mishka-release/$p@next."
   done
   ```

3. **Add the trusted publisher.** For each of the three packages, on npmjs.com, open the package, then **Settings**, then **Trusted publishing**, and choose GitHub Actions with:

   | Field | Value |
   |---|---|
   | Organization or user | `mishka-release-management` |
   | Repository | `mishka` |
   | Workflow filename | `release.yml` |
   | Environment | `npm` |

   Allow `npm publish`. Then, under **Publishing access**, choose "Require two-factor authentication and disallow tokens", so only the workflow and you can publish.

4. **Publish within 2 days.** A new trusted publisher expires if nothing publishes with it within 2 days, and then it can't be used or edited. So add it just before you merge the first "Version Packages (next)" pull request, and merge it the same day. If it expires, delete the trusted publisher, add it again, and publish within 2 days.

5. **Make the image public.** The first push creates `mishka-app` under the organization's packages as private. Open it on GitHub, then **Package settings**, and change its visibility to public.

The workflow also creates a GitHub environment called `npm` on its first publish. You can add protection to it in the repository settings, such as allowing only `develop` and `main`, or requiring your approval before each publish.

## When something goes wrong

- **The publish job fails with E404 or ENEEDAUTH.** The trusted publisher doesn't match the run. Check each field above, and that the job ran in the `npm` environment. npm doesn't check the fields when you save them.
- **A package was published and another wasn't.** Rerun the failed job. `changeset publish` skips versions that already exist.
- **A bad version was published.** Don't unpublish. Publish a fixed version, and run `npm dist-tag add @mishka-release/<package>@<good version> <next or latest>` if the tag must move back first.
