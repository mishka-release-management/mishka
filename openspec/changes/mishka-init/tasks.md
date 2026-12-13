# Tasks

## 1. CLI skeleton

- [ ] 1.1 Add `commander` and `@clack/prompts` to `packages/cli`, a `bin` entry `mishka` pointing at the built `main.js` with a node shebang, and verify `pnpm build` then `node packages/cli/dist/main.js --help` prints usage
- [ ] 1.2 Write `runCommand` and the error-to-exit-code mapping in `packages/cli/src/main.ts`, plus `src/output.ts`; verify with the test "Auth error exit code" and a test that a `ConfigError` exits 1

## 2. Core pieces

- [ ] 2.1 Write `renderCentralConfig` in `packages/core/src/config/scaffold.ts`; verify with a test that its output for two repos parses with `parseCentralConfig`
- [ ] 2.2 Write `suggestMetaRepoName` in `packages/core/src/config/naming.ts`; verify with the test "Recommends the meta repo naming convention"
- [ ] 2.3 Write `createRepo` and `addTopic` in `packages/core/src/github/adapters/repos.ts` with recorded fixtures; verify with the tests "Tags the meta repo" and "Existing topics are kept", including that a repeat `addTopic` makes no write

## 3. mishka init

- [ ] 3.1 Write `packages/cli/src/commands/init.ts` with the prompt interface, flag handling and the `wx` write; verify with the tests "Scaffold a meta repo" (asserting the written file parses with the v1 schema) and "Non-interactive init"
- [ ] 3.2 Add the overwrite check before any prompt and `--force`; verify with the test "Existing config is not overwritten", asserting the file bytes are unchanged
- [ ] 3.3 Add git-remote detection and the skip-topic path; verify with the test "Not a GitHub repository"

## 4. Wrap-up

- [ ] 4.1 Add changesets for `@mishka/core` and `@mishka/cli`, and run `pnpm lint`, `pnpm typecheck`, `pnpm test` and `openspec validate mishka-init`; verify all pass

## Workflow follow-up

- Archive after merge, after `add-config-schema-v1` and `add-github-client-factory`.
