# Tasks

## 1. Config

- [ ] 1.1 Add `release.owners` and `normalizeLogin`, regenerate the config schema, and add the validate warning; verify with a test named "Owners missing" and `pnpm schemas` showing no diff

## 2. Trusted reading

- [ ] 2.1 Add `EventTrust`, `trustFrom` and the new `readEvents`/`readIssueEvents` returning `ReadEvents`; verify with tests named "Forged event ignored", "Bot events trusted" and "Owner events trusted", plus a forged damaged header that doesn't throw
- [ ] 2.2 Update `releaseStatus` and the CLI `status` and `log` commands to pass the trust and print ignored comments as warnings; verify with their existing tests and one warning test

## 3. Waivers

- [ ] 3.1 Change `evaluateGates` to take `{ event, author }` and `trust`, and apply the waiver rule; verify with a test named "Bot waiver for a non-owner" and an owner waiver that counts

## 4. Writing guard

- [ ] 4.1 Add `requireOwner` in the CLI; verify with a test named "Writer is not an owner"

## 5. Wrap-up

- [ ] 5.1 Add changesets for core and cli, and run `pnpm lint`, `pnpm typecheck`, `pnpm test` and `openspec validate trust-events-by-author --strict`; verify all pass

## Workflow follow-up

- Archive after merge. Update #45 so waivers check owners as well as the gate's approvers, per this change.
