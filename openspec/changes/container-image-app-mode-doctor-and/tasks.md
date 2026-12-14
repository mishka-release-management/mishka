# Tasks

## 1. Service

- [x] 1.1 Add `ReleaseQueue.idle()`, the per-client limit and `shutdown.ts`, wired in `main.ts`; verify with tests named "Graceful shutdown" and "Missing secret", a 429 above the limit, and a drain that hits its deadline

## 2. Doctor

- [x] 2.1 Write `checkAppInstallations` in core and `doctor --app` in the CLI; verify with tests named "Doctor in App mode" and "Missing permission", using a fake GitHub and a generated key

## 3. Image and CI

- [x] 3.1 Add the `Dockerfile`, `.dockerignore` and the `container` CI job; verify by building and running the image locally, which covers the "Start with three secrets" scenario
- [x] 3.2 Write `docs/app.md` and link it from the README

## 4. Wrap-up

- [x] 4.1 Add changesets for core, cli and app, and run `pnpm lint`, `pnpm typecheck`, `pnpm test` and `openspec validate container-image-app-mode-doctor-and --strict`; verify all pass

## Workflow follow-up

- Archive after merge. Publish the image with the first release to main.
