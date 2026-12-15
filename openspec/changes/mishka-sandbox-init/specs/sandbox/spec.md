# Spec Delta

## Purpose

The standalone `mishka-sandbox` tool (`tools/sandbox`, outside the product CLI and core) stands up a poly-repo Mishka sandbox in an organization the user created: a meta repo and three service repos with something to release, for end-to-end tests, demos and a guided walkthrough.

## ADDED Requirements

### Requirement: Stand up a poly-repo sandbox

`mishka-sandbox init <org>` SHALL create, in an existing organization, the public repositories `demo-meta`, `demo-api`, `demo-web` and `demo-worker`, each with its own commit history, and configure them for a release.

#### Scenario: Repositories exist with the expected shape
- **GIVEN** an empty organization the user administers
- **WHEN** `mishka-sandbox init <org>` runs
- **THEN** the org contains public repos demo-meta, demo-api, demo-web and demo-worker, each tagged with the topic "mishka-sandbox"
- **AND** each service repo has "develop" and "main" branches with different histories and a stack of its own
- **AND** each service repo has "uat" and "prod" environments, a CI workflow and a deploy.yml workflow with an "environment" input
- **AND** each service repo has a .mishka.yml
- **AND** demo-meta has a mishka.yml that passes "mishka validate", lists the three services, names the user under release.owners, and carries the "mishka-releases" topic

#### Scenario: Demo deploy workflow
- **GIVEN** the deploy.yml workflow in demo-api
- **WHEN** it is dispatched with environment "uat"
- **THEN** it prints the commit SHA and environment
- **AND** it succeeds unless the input "fail" is "true"

#### Scenario: Repository settings
- **WHEN** `mishka-sandbox init <org>` runs
- **THEN** "main" in each service repo is protected by a ruleset that requires a pull request and blocks force pushes and deletion, with repository admins allowed to bypass
- **AND** GitHub Actions in each repo may create and approve pull requests

#### Scenario: Project board
- **WHEN** `mishka-sandbox init <org>` runs
- **THEN** the org has a "Mishka sandbox" Project whose Status field has the options Backlog, In progress, Ready for release and Released
- **AND** the seeded pull requests are on it as Ready for release

#### Scenario: App install link
- **WHEN** `mishka-sandbox init <org>` finishes
- **THEN** it prints the link to install a Mishka App on the org, and the next steps of the walkthrough

### Requirement: Seeded release scenario

A new or reset sandbox SHALL hold one release's worth of work that exercises the migration, env key and backmerge prechecks.

#### Scenario: Seeded scenario
- **WHEN** `mishka-sandbox init <org>` creates the sandbox
- **THEN** demo-api develop has one merged pull request that adds a migration file not on main
- **AND** demo-web develop has one merged pull request that adds a key to .env.example
- **AND** demo-worker main has one merged hotfix pull request whose commit is not on develop
- **AND** demo-meta has no open release issues

### Requirement: Idempotent reruns

Running `mishka-sandbox init <org>` on an intact sandbox SHALL write nothing.

#### Scenario: Safe to run twice
- **GIVEN** `mishka-sandbox init <org>` just ran
- **WHEN** it runs again
- **THEN** it writes nothing and says the sandbox is up to date

#### Scenario: Release in progress is kept
- **GIVEN** a sandbox where a release is open and develop has moved on
- **WHEN** `mishka-sandbox init <org>` runs without --reset
- **THEN** it leaves branches, tags, issues and pull requests as they are
- **AND** it says that --reset puts the sandbox back to the seeded scenario

### Requirement: Reset

`mishka-sandbox init <org> --reset` SHALL put every sandbox repo back to the seeded scenario without deleting repositories.

#### Scenario: Reset to the seeded scenario
- **GIVEN** a sandbox where a release was opened, tagged and closed
- **WHEN** `mishka-sandbox init <org> --reset` runs
- **THEN** every branch of the four repos holds the seeded contents and history again, and other branches are deleted
- **AND** all "rel/*" tags are deleted, and open issues and pull requests are closed
- **AND** the seeded pull requests are merged again

#### Scenario: Reset twice
- **GIVEN** `mishka-sandbox init <org> --reset` just ran
- **WHEN** it runs again
- **THEN** every branch holds the same files as after the first reset, with the same seeded scenario

#### Scenario: Reset needs confirmation
- **GIVEN** no terminal is attached
- **WHEN** `mishka-sandbox init <org> --reset` runs without --yes
- **THEN** it exits with code 1 before any write and asks for --yes

### Requirement: Only the sandbox is touched

The command SHALL change only the named organization and only repositories that carry the "mishka-sandbox" topic or that it creates.

#### Scenario: Repositories it did not create are left alone
- **GIVEN** a repo named demo-api in the org without the "mishka-sandbox" topic
- **WHEN** `mishka-sandbox init <org>` runs
- **THEN** it exits with code 1 before any write and names the repo

#### Scenario: Not an organization
- **GIVEN** a name that is a user account or does not exist
- **WHEN** `mishka-sandbox init <name>` runs
- **THEN** it exits with code 1 before any write and says the org must be created first, with the link to create one

### Requirement: Dry run

`mishka-sandbox init <org> --dry-run` SHALL list every write the command would make and make none.

#### Scenario: Dry run
- **WHEN** `mishka-sandbox init <org> --dry-run` runs, with or without --reset
- **THEN** it lists every write it would make and sends no write request

### Requirement: Token scopes checked first

The command SHALL check, before any write, that a classic token has the scopes it needs.

#### Scenario: Missing token scopes
- **GIVEN** a classic token without the "project" scope
- **WHEN** `mishka-sandbox init <org>` runs
- **THEN** it exits with code 1 before any write and prints the "gh auth refresh" command that adds the missing scopes

### Requirement: Guided walkthrough

The tool's README SHALL include a walkthrough that goes from an empty org to a closed release on the sandbox.

#### Scenario: Walkthrough
- **GIVEN** a new user with an empty org
- **WHEN** they follow the README of `tools/sandbox`
- **THEN** it takes them through init, doctor, open 0.1.0, refresh, sync, promote prod and close, naming for each step the command to run and what they should see
