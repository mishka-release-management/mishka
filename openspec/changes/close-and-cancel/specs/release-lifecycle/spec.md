# Spec Delta

## ADDED Requirements

### Requirement: Close and cancel

`mishka close` SHALL finish a release only when gates pass, no deploy of a changed repo is running in the last environment and deployed SHAs match the manifest, where a release owner's tick on the Deploy item stands for a repo with no deploy workflow; `mishka cancel` SHALL end it without tags and record why, and SHALL refuse once release tags exist.

#### Scenario: Close a completed release
- **GIVEN** every prod gate has passed
- **AND** every changed repo's last prod deploy used its manifest SHA
- **WHEN** I run "mishka close"
- **THEN** tags are created, backmerge items added if needed, a final summary comment posted
- **AND** the release issue and sub-issues are closed

#### Scenario: Close with an open gate
- **GIVEN** the prod sign-off gate is open
- **WHEN** I run "mishka close"
- **THEN** it exits with code 1 and lists the open gate

#### Scenario: Close with a deploy mismatch
- **GIVEN** demo-web's last prod deploy used a SHA outside the manifest
- **WHEN** I run "mishka close"
- **THEN** it exits with code 1 and names demo-web and both SHAs

#### Scenario: Cancel
- **WHEN** I run "mishka cancel --reason 'Blocking bug in payments'"
- **THEN** no tags are created
- **AND** the reason is recorded and the issue is closed as "not planned"

#### Scenario: Close before the last environment
- **GIVEN** the release is in uat and prod comes after it
- **WHEN** I run "mishka close"
- **THEN** it exits with code 1 and says to promote to prod first

#### Scenario: Close resumes
- **GIVEN** close stopped after creating the tags
- **WHEN** I run "mishka close" again
- **THEN** it finishes without creating or posting anything twice

#### Scenario: Close a repo with no deploy workflow
- **GIVEN** demo-worker has no deploy workflow
- **WHEN** I run "mishka close"
- **THEN** it exits with code 1 and says to tick the prod deploy item for demo-worker until a release owner has ticked it for the manifest SHA

#### Scenario: Close while a deploy is running
- **GIVEN** a prod deploy run of demo-api has not completed
- **WHEN** I run "mishka close"
- **THEN** it exits with code 1, names the run URL and creates no tags

#### Scenario: Cancel after tagging
- **GIVEN** the release tag exists on a changed repo
- **WHEN** I run "mishka cancel"
- **THEN** it exits with code 1 and says to finish with "mishka close"

#### Scenario: Manifest revised before tagging
- **GIVEN** the manifest revision changes after close's checks
- **WHEN** close reaches tagging
- **THEN** it exits with code 1, creates no tags and says to run close again
