# Spec Delta

## Purpose

Defines the `mishka` command-line interface: the commands people run, the flags and prompts they answer, what each command prints, and the exit codes scripts can rely on.

## ADDED Requirements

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
