# Tasks

## 1. Packages

- [ ] 1.1 Rename `@mishka/*` to `@mishka-release/*` in package manifests, imports, `tsconfig.json`, `vitest.config.ts`, the `Dockerfile`, existing changesets and the lockfile; drop `private`; add `publishConfig` and `repository`; verify `pnpm build`, `pnpm typecheck` and `pnpm test` pass and `grep -r "@mishka/"` finds nothing outside archived changes
- [ ] 1.2 Enter changesets pre mode with the tag `next` and set `access: public` in `.changeset/config.json`; verify `.changeset/pre.json` has `mode: "pre"` and `tag: "next"`

## 2. Release guard

- [ ] 2.1 Write `scripts/release-guard.mjs` with `checkRelease` and `imageTags`; verify with tests named "Main refuses to publish in pre mode", "Develop refuses to publish outside pre mode", "Promote develop to main", "Publish to next from develop" and "Publish to latest from main"

## 3. Workflow

- [ ] 3.1 Rewrite `.github/workflows/release.yml` for `main` and `develop` with a publish job (OIDC, `id-token: write`) and an image job (`packages: write`); verify the pinned-actions test passes and a test named "Publish to next from develop" checks the workflow's triggers, permissions and the absence of `NPM_TOKEN`
- [ ] 3.2 Verify the package manifests with a test named "Install the CLI from either channel": the CLI is `@mishka-release/cli`, public, with the `mishka` bin and provenance

## 4. Docs

- [ ] 4.1 Write `docs/release.md` (channels, promotion, one-time setup with the 2-day limit) and point the README, `docs/app.md` and `.changeset/README.md` at it

## 5. Wrap-up

- [ ] 5.1 Add a changeset for the rename, and run `pnpm lint`, `pnpm typecheck`, `pnpm test` and `openspec validate release-channels-npm-and-container-image --strict`; verify all pass

## Workflow follow-up

- The maintainer does the one-time setup in `docs/release.md` before merging the first "Version Packages (next)" PR.
- Archive after merge.
