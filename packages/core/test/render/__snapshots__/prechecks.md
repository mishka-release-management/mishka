## Prechecks

The checks for each repository. Tick a manual item once you have verified it.

<!-- mishka:begin precheck:api -->
### api

- **Pass:** Commits ahead: 4 commits ahead
- [ ] <!-- mishka:item precheck:api:migrations 55306efc2ef2 --> Migrations reviewed: 2 new migration files
<!-- mishka:end precheck:api -->
<!-- mishka:begin precheck:web -->
### web

- **Fail:** Backmerge: 1 commit on main is missing
- **Warning:** Env keys: PAYMENTS\_URL is new
<!-- mishka:end precheck:web -->
<!-- mishka:begin precheck:worker -->
### worker

- **Pass:** Commits ahead: unchanged
<!-- mishka:end precheck:worker -->