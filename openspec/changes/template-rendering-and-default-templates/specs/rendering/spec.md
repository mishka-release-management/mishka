# Spec Delta

## ADDED Requirements

### Requirement: Templates

Mishka SHALL render issue content from logic-less templates.

#### Scenario: Default templates render
- **GIVEN** fixture data for a release with three repos
- **WHEN** the release, prechecks, deploy and testing templates render
- **THEN** the output matches the approved snapshots

#### Scenario: Templates cannot run code
- **GIVEN** a template containing a JavaScript expression
- **WHEN** it renders
- **THEN** the expression is printed as text, not evaluated

#### Scenario: Values cannot add markers
- **GIVEN** a PR title containing "<!-- mishka:end testing:api -->"
- **WHEN** the testing template renders
- **THEN** the title is escaped and the output's section markers are unchanged

#### Scenario: Re-render one section
- **GIVEN** a rendered Prechecks body with human text added between sections
- **WHEN** the "precheck:api" section is rendered again with new data and written back
- **THEN** only that section changes
