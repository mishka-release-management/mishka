# cli Specification

## Purpose

Defines the `mishka` command-line interface: the commands people run, the flags and prompts they answer, what each command prints, and the exit codes scripts can rely on.

## Requirements

### Requirement: mishka init

`mishka init` SHALL scaffold a valid meta repo config, recommend the `<product>-releases` naming convention and tag the repo with the `mishka-releases` topic.

#### Scenario: Scaffold a meta repo
- **GIVEN** an empty directory
- **WHEN** I run "mishka init" and enter two repos
- **THEN** mishka.yml is written with those repos, uat and prod environments, and version 1
- **AND** the file passes "mishka validate"

#### Scenario: Existing config is not overwritten
- **GIVEN** mishka.yml already exists
- **WHEN** I run "mishka init"
- **THEN** the command exits with code 1 and the file is unchanged
- **AND** "--force" is suggested

#### Scenario: Recommends the meta repo naming convention
- **GIVEN** I run "mishka init --create-repo" for product "payments" in org "acme"
- **WHEN** asked for the repository name
- **THEN** the suggested default is "payments-releases"
- **AND** when the organization has a single release train the suggestion is "mishka-releases"

#### Scenario: Tags the meta repo
- **GIVEN** "mishka init" created or ran in a GitHub repository
- **WHEN** it finishes
- **THEN** the repository has the GitHub topic "mishka-releases"

#### Scenario: Non-interactive init
- **GIVEN** an empty directory and no terminal attached
- **WHEN** I run "mishka init --repo api=acme/api --repo web=acme/web"
- **THEN** mishka.yml is written without any prompt
- **AND** the command exits with code 0

#### Scenario: Existing topics are kept
- **GIVEN** the meta repo already has the topic "platform"
- **WHEN** "mishka init" adds the "mishka-releases" topic
- **THEN** the repository has both "platform" and "mishka-releases"

#### Scenario: Not a GitHub repository
- **GIVEN** an empty directory that is not a git repository with a GitHub remote
- **AND** "--create-repo" is not given
- **WHEN** "mishka init" finishes
- **THEN** mishka.yml is written, no topic is added, and the output says how to add the topic later

#### Scenario: Tags the meta repo: no token skips tagging with a note
- **GIVEN** a GitHub repository and no GitHub token
- **AND** "--create-repo" is not given
- **WHEN** "mishka init" has written mishka.yml
- **THEN** no topic is added, the output says how to add it later, and the command exits with code 0

#### Scenario: Rerun with --create-repo reuses the meta repo
- **GIVEN** the repository to create already exists with the topic "mishka-releases"
- **WHEN** I run "mishka init --create-repo" again
- **THEN** the repository is used without asking and nothing is created

#### Scenario: Existing repository is not adopted without confirmation
- **GIVEN** the repository to create already exists without the topic "mishka-releases"
- **WHEN** I run "mishka init --create-repo" and do not confirm, or there is no terminal
- **THEN** the command exits with code 1 and nothing is written

### Requirement: Exit codes

Every `mishka` command SHALL exit with 0 on success, 1 on a validation or gate failure, and 2 on a GitHub API or authentication error.

#### Scenario: Auth error exit code
- **GIVEN** no GitHub token is available
- **WHEN** I run "mishka init --create-repo"
- **THEN** the command exits with code 2 and says how to authenticate

### Requirement: mishka validate

`mishka validate` SHALL fail with a specific message for any config, repo or branch problem.

#### Scenario: Valid setup
- **GIVEN** the demo org config
- **WHEN** I run "mishka validate"
- **THEN** it exits with code 0 and prints one OK line per repo

#### Scenario: Broken config: a repo that does not exist
- **GIVEN** a config with a repo that does not exist
- **WHEN** I run "mishka validate"
- **THEN** it exits with code 1
- **AND** the output names the repo name

#### Scenario: Broken config: a source branch that is missing
- **GIVEN** a config with a source branch that is missing
- **WHEN** I run "mishka validate"
- **THEN** it exits with code 1
- **AND** the output names the repo and branch name

#### Scenario: Broken config: deploy_order naming an unknown repo
- **GIVEN** a config with deploy_order naming an unknown repo
- **WHEN** I run "mishka validate"
- **THEN** it exits with code 1
- **AND** the output names the unknown name

#### Scenario: Several problems reported together
- **GIVEN** a config where repo "api" does not exist and repo "web" has no branch "develop"
- **WHEN** I run "mishka validate"
- **THEN** it exits with code 1
- **AND** the output names both problems

#### Scenario: JSON output
- **GIVEN** a valid config
- **WHEN** I run "mishka validate --json"
- **THEN** it prints a JSON object with "ok" true and one entry per repo

#### Scenario: No config file
- **GIVEN** a directory with no mishka.yml
- **WHEN** I run "mishka validate"
- **THEN** it exits with code 1 and suggests "mishka init"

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
