# publishing Specification

## Purpose

Defines how Mishka itself is released: the `@mishka-release` npm packages and the App image, the `next` channel from `develop` and the `latest` channel from `main`, the guard that keeps each branch on its channel, and the maintainer approval every publish waits for.

## Requirements

### Requirement: Release channels

Mishka SHALL publish its npm packages and App image on two channels: `next` from `develop` and `latest` from `main`. The App image SHALL be pushed only when `@mishka-release/app` is published, tagged with its version. Packages SHALL be published under the `@mishka-release` scope with trusted publishing and provenance.

#### Scenario: Publish to next from develop
- **GIVEN** develop is in pre mode with the tag "next"
- **WHEN** a "Version Packages" PR bumping cli and app to 0.1.0-next.0 merges into develop
- **THEN** "@mishka-release/cli@0.1.0-next.0" is published under the "next" dist-tag with provenance
- **AND** because "@mishka-release/app@0.1.0-next.0" was published, the App image is pushed as "next" and "0.1.0-next.0"

#### Scenario: Publish to latest from main
- **GIVEN** main is not in pre mode
- **WHEN** a "Version Packages" PR bumping cli and app to 0.1.0 merges into main
- **THEN** "@mishka-release/cli@0.1.0" is published under the "latest" dist-tag with provenance
- **AND** because "@mishka-release/app@0.1.0" was published, the App image is pushed as "latest" and "0.1.0"

#### Scenario: Install the CLI from either channel
- **GIVEN** both channels have published
- **WHEN** I run "npm i -g @mishka-release/cli@next" or "npm i -g @mishka-release/cli"
- **THEN** the "mishka" command is installed from that channel

### Requirement: Release guard

The release workflow SHALL refuse to version or publish when the branch and the changesets pre mode do not match its channel.

#### Scenario: Main refuses to publish in pre mode
- **GIVEN** `.changeset/pre.json` exists on main
- **WHEN** the release workflow would publish
- **THEN** it fails without publishing and says to run "changeset pre exit"

#### Scenario: Develop refuses to publish outside pre mode
- **GIVEN** develop has no `.changeset/pre.json`, or it is not in pre mode with the tag "next"
- **WHEN** the release workflow runs on develop
- **THEN** it fails without publishing and says to run "changeset pre enter next"

#### Scenario: Promote develop to main
- **GIVEN** a pull request into main whose `.changeset/pre.json` is in exit mode
- **WHEN** it merges
- **THEN** the release workflow opens a "Version Packages" PR that removes `.changeset/pre.json` and bumps to normal versions, and publishes nothing until that PR merges

### Requirement: Maintainer-only publishing

New npm versions SHALL stay staged until the maintainer approves them on npm, pushing the App image SHALL wait for the maintainer's approval, and both SHALL run only from `develop` or `main`.

#### Scenario: Publishing waits for the maintainer
- **GIVEN** a "Version Packages" PR merged into develop
- **WHEN** the release workflow runs the publish job
- **THEN** npm holds the new versions as staged until BlaiseMoses01 approves them on npm
- **AND** npm accepts the staged publish only from a job in the "npm" environment
- **AND** the image job waits in the "ghcr" environment until BlaiseMoses01 approves it
