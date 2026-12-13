# Spec Delta

## ADDED Requirements

### Requirement: mishka doctor

`mishka doctor` SHALL report each missing permission or unreachable repo by name.

#### Scenario: Missing issue write access
- **GIVEN** my token cannot write issues in demo-meta
- **WHEN** I run "mishka doctor"
- **THEN** it reports "Issues: write" missing for demo-meta
- **AND** exits with code 1

#### Scenario: Healthy setup
- **GIVEN** my token has every required permission on every listed repo
- **WHEN** I run "mishka doctor"
- **THEN** every check shows OK and it exits with code 0

#### Scenario: Unreachable repo
- **GIVEN** mishka.yml lists acme/worker and my token cannot read it
- **WHEN** I run "mishka doctor"
- **THEN** it reports acme/worker as unreachable
- **AND** exits with code 1

#### Scenario: Doctor makes no changes
- **WHEN** I run "mishka doctor" with a token that has write access everywhere
- **THEN** no issue, ref, tag or deployment is created or changed in any repo

#### Scenario: JSON output keeps the report and the exit code
- **WHEN** I run "mishka doctor --json"
- **THEN** it prints the permission report, with the token, repos and checks, as JSON
- **AND** exits with the same code as without "--json"

### Requirement: Required permissions in token mode

In token mode, Mishka SHALL require Issues write and Contents read on the meta repo, and Contents write, Pull requests read and Actions read on each service repo.

#### Scenario: Service repo without tag access
- **GIVEN** my token can read but not write contents in acme/api
- **WHEN** I run "mishka doctor"
- **THEN** it reports "Contents: write" missing for acme/api
