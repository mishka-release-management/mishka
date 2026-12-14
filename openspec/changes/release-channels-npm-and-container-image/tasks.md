# Tasks

## 1. Packages

- [x] 1.1 Rename `@mishka/*` to `@mishka-release/*` in package manifests, imports, `tsconfig.json`, `vitest.config.ts`, the `Dockerfile`, existing changesets and the lockfile; drop `private`; add `publishConfig` and `repository`; verify `pnpm build`, `pnpm typecheck` and `pnpm test` pass and `grep -r "@mishka/"` finds nothing outside OpenSpec change history
- [x] 1.2 Enter changesets pre mode with the tag `next` and set `access: public` in `.changeset/config.json`; verify `.changeset/pre.json` has `mode: "pre"` and `tag: "next"`

## 2. Release guard

- [x] 2.1 Write `scripts/release-guard.mjs` with `checkRelease` and `imageTags`; verify with tests named "Main refuses to publish in pre mode", "Develop refuses to publish outside pre mode", "Promote develop to main", "Publish to next from develop" and "Publish to latest from main"

## 3. Workflow

- [x] 3.1 Rewrite `.github/workflows/release.yml` for `main` and `develop` with select, version, publish (OIDC, `id-token: write`) and image (`packages: write`) jobs; verify the pinned-actions test passes and a test named "Publish to next from develop" checks the workflow's triggers, permissions and the absence of `NPM_TOKEN`
- [x] 3.2 Verify the package manifests with a test named "Install the CLI from either channel": the CLI is `@mishka-release/cli`, public, with the `mishka` bin and provenance

## 3b. Maintainer-only publishing

- [x] 3.3 Put the publish job in the `npm` environment and the image job in `ghcr`, add `workflow_dispatch`, and add `scripts/setup-release-environments.sh`; verify with a test named "Publishing waits for the maintainer" that checks both environments and the script's reviewer and branch policy

## 4. Docs

- [x] 4.1 Write `docs/release.md` (channels, promotion, who can publish, one-time setup with the 2-day limit) and point the README, `docs/app.md` and `.changeset/README.md` at it

## 5. Wrap-up

- [x] 5.1 Add a changeset for the rename, and run `pnpm lint`, `pnpm typecheck`, `pnpm test` and `openspec validate release-channels-npm-and-container-image --strict`; verify all pass

## Workflow follow-up

- The maintainer does the one-time setup in `docs/release.md` before merging the first "Version Packages (next)" PR.
- Archive after merge.
