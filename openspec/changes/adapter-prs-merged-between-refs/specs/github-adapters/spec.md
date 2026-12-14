# Spec Delta

## ADDED Requirements

### Requirement: PRs between refs

The PR adapter SHALL list PRs merged between two refs with their labels and SHALL report commits that have no PR.

#### Scenario: Merged PRs in range
- **GIVEN** PRs 12, 14 and 15 were merged into develop after tag "rel/1.3.0"
- **WHEN** I list PRs between "rel/1.3.0" and the develop head SHA
- **THEN** PRs 12, 14 and 15 are returned with title, author, labels and merge SHA

#### Scenario: Commit with no PR
- **GIVEN** a commit pushed directly to develop in that range
- **WHEN** I list PRs
- **THEN** the commit is returned in an "unlinked commits" list

#### Scenario: PR with several commits listed once
- **GIVEN** PR 14 was merged with a merge commit and brought 4 commits into the range
- **WHEN** I list PRs
- **THEN** PR 14 appears once
- **AND** none of its 4 commits appear as unlinked

#### Scenario: PR merged into another branch is ignored
- **GIVEN** a commit in the range is also linked to PR 9, which was merged into a different branch
- **AND** the commit belongs to no PR merged into develop
- **WHEN** I list PRs
- **THEN** PR 9 is not returned and the commit is listed as unlinked

#### Scenario: Merged PR beyond the first page of associated PRs
- **GIVEN** a commit in the range is associated with more PRs than one page holds
- **AND** the PR merged into develop is not on the first page
- **WHEN** I list PRs
- **THEN** that PR is returned and the commit is not listed as unlinked

#### Scenario: Range with more than 300 changed files
- **GIVEN** the range changes 300 files or more
- **WHEN** I list PRs
- **THEN** the PRs are returned without reading the changed files

#### Scenario: Empty range
- **GIVEN** the two refs point at the same commit
- **WHEN** I list PRs
- **THEN** no PRs and no unlinked commits are returned
