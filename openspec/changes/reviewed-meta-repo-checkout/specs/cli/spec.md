# Spec Delta

## ADDED Requirements

### Requirement: Reviewed meta repo config

Release commands that write SHALL run only when the meta repo checkout's mishka.yml and hook files match its default branch on GitHub.

#### Scenario: Local edits
- **GIVEN** mishka.yml has uncommitted changes
- **WHEN** I run "mishka refresh"
- **THEN** it exits with code 1 and says to commit and merge the change first

#### Scenario: Feature branch
- **GIVEN** the checkout is on branch feature/x of the meta repo
- **WHEN** I run "mishka open 1.5.0"
- **THEN** it exits with code 1 and names the default branch

#### Scenario: Dry run
- **GIVEN** the checkout is on branch feature/x
- **WHEN** I run "mishka open 1.5.0 --dry-run"
- **THEN** it runs and warns that the config is unreviewed

#### Scenario: Behind the default branch
- **GIVEN** the checkout is on main but GitHub's main has a newer commit
- **WHEN** I run "mishka promote prod"
- **THEN** it exits with code 1 and says to pull first

#### Scenario: Override for local testing
- **GIVEN** the checkout is on branch feature/x
- **WHEN** I run "mishka refresh --allow-unreviewed-config"
- **THEN** it runs and its events note that the config was unreviewed
