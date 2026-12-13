# github-adapters Specification

## Purpose

Defines how Mishka connects to GitHub: one way to create clients, how a token is found, how rate limits are handled and how API calls are counted, so every adapter behaves the same.

## Requirements

### Requirement: GitHub client

Mishka SHALL create GitHub clients through one factory that handles authentication, retries on rate limits and counts API calls. REST and GraphQL requests from one client SHALL share its authentication and counters.

#### Scenario: REST and GraphQL share one client
- **GIVEN** a client created with a token
- **WHEN** it makes one REST request and one GraphQL request
- **THEN** both requests carry the same token

### Requirement: Token resolution in self-managed mode

In self-managed mode, Mishka SHALL use the first token it finds from `GH_TOKEN`, then `GITHUB_TOKEN`, then the output of `gh auth token`, and SHALL fail with an auth error when none is available.

#### Scenario: Token from environment
- **GIVEN** GH_TOKEN is set
- **WHEN** a client is created in self-managed mode
- **THEN** requests are authenticated with that token
- **AND** "gh auth token" is not run

#### Scenario: Token from GITHUB_TOKEN
- **GIVEN** GH_TOKEN is not set
- **AND** GITHUB_TOKEN is set
- **WHEN** a client is created in self-managed mode
- **THEN** requests are authenticated with the GITHUB_TOKEN value

#### Scenario: Token from gh CLI
- **GIVEN** GH_TOKEN is not set
- **AND** "gh auth token" returns a token
- **WHEN** a client is created
- **THEN** requests use the token from gh

#### Scenario: No token available
- **GIVEN** GH_TOKEN and GITHUB_TOKEN are not set
- **AND** "gh auth token" fails or gh is not installed
- **WHEN** a client is created in self-managed mode
- **THEN** creation fails with an auth error that tells the user to set GH_TOKEN or run "gh auth login"
- **AND** the error maps to exit code 2

### Requirement: Rate-limit handling

The client SHALL wait and retry a request once when GitHub reports a rate limit it can wait out, and SHALL fail with a GitHub API error otherwise.

#### Scenario: Secondary rate limit
- **GIVEN** the API responds 403 with a retry-after header of 2 seconds
- **WHEN** the request is made
- **THEN** the client waits 2 seconds and retries once

#### Scenario: Secondary rate limit twice
- **GIVEN** the API responds 403 with a retry-after header on the request and on its retry
- **WHEN** the request is made
- **THEN** the request fails with a rate-limit error after one retry
- **AND** the error maps to exit code 2

#### Scenario: Primary rate limit far from reset
- **GIVEN** the API responds 403 with x-ratelimit-remaining 0 and a reset time 30 minutes away
- **WHEN** the request is made
- **THEN** the request fails without waiting, with an error that states the reset time

### Requirement: Call budget

The client SHALL count every REST and GraphQL request it sends, retries included, and SHALL log the totals at debug level when a command finishes.

#### Scenario: Call budget logging
- **WHEN** a command finishes
- **THEN** the number of REST and GraphQL calls it made is logged at debug level

### Requirement: Token secrecy

Mishka SHALL NOT write a token to logs, error messages or command output.

#### Scenario: Token kept out of logs
- **GIVEN** a client created with the token "ghs_REDACTED_TEST"
- **WHEN** a request fails and the error and debug logs are captured
- **THEN** none of the captured text contains "ghs_REDACTED_TEST"

### Requirement: Issues

The issues adapter SHALL create issues and sub-issues, update bodies only when the caller's read is current, and post comments.

#### Scenario: Create an issue with sub-issues
- **WHEN** I create a parent issue and three sub-issues in demo-meta
- **THEN** each sub-issue is linked to the parent

#### Scenario: Update body with a guard
- **GIVEN** I read issue 42 with updated_at T1
- **AND** someone edits issue 42 afterwards
- **WHEN** I update the body with guard T1
- **THEN** the update is refused with a conflict error

#### Scenario: Update body with a current guard
- **GIVEN** I read issue 42 with updated_at T1
- **AND** nobody has edited issue 42 since
- **WHEN** I update the body with guard T1
- **THEN** the body is updated and the new updated_at is returned

#### Scenario: Unchanged body is not written
- **GIVEN** issue 42's body equals the new body
- **WHEN** I update the body
- **THEN** no write is made

#### Scenario: Post and list comments
- **WHEN** I post a comment on issue 42
- **THEN** listing comments on issue 42 returns it with its author and body

#### Scenario: List more than 100 comments
- **GIVEN** issue 42 has 140 comments
- **WHEN** I list its comments
- **THEN** all 140 are returned, oldest first

#### Scenario: Comments cannot be edited
- **WHEN** a caller looks for a way to edit or delete a comment through the adapter
- **THEN** the adapter offers none
