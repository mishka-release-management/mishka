# Spec Delta

## ADDED Requirements

### Requirement: App auth

In App mode, Mishka SHALL act as `mishka[bot]` using installation tokens that renew automatically.

#### Scenario: Act as the bot
- **GIVEN** the App is installed on the demo org
- **WHEN** the core posts a comment in App mode
- **THEN** the comment author is "mishka[bot]"

#### Scenario: Token renewal
- **GIVEN** an installation token that expires in 1 minute
- **WHEN** a request is made after it expires
- **THEN** a new token is fetched and the request succeeds

#### Scenario: Revoked token
- **GIVEN** a cached installation token that GitHub now rejects with 401
- **WHEN** a request is made
- **THEN** a new token is fetched once and the request is retried
