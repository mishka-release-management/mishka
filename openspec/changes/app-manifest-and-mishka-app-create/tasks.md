# Tasks

## 1. Manifest

- [ ] 1.1 Write `APP_PERMISSIONS`, `APP_EVENTS` and `appManifest` in `packages/core/src/app/manifest.ts`; generate `app-manifest.yml` from the schemas script; verify with tests named "Permissions match the spec" and "Manifest file is generated", and `pnpm schemas` showing no diff

## 2. mishka app create

- [ ] 2.1 Write `packages/cli/src/commands/app-create.ts` with the env-file check, local server, start page, state check, code exchange and env-file write in design.md; register `app create`
- [ ] 2.2 Verify with CLI tests named "Create the App", "Callback with the wrong state" and "Existing credentials are kept", using a recorded conversion fixture and an injected opener

## 3. Wrap-up

- [ ] 3.1 Add changesets for `@mishka/core` and `@mishka/cli`, and run `pnpm lint`, `pnpm typecheck`, `pnpm test` and `openspec validate app-manifest-and-mishka-app-create --strict`; verify all pass

## Workflow follow-up

- Archive after merge.
- Blaise to run it once against a real org before main, since the browser flow can't be tested in CI.
