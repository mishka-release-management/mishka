# Spec Delta

## ADDED Requirements

### Requirement: init re-prompts for bad names

`mishka init` SHALL re-prompt for names that are not ID-safe.

#### Scenario: Bad name at the init prompt
- **WHEN** I enter "my api" as a repo name in mishka init
- **THEN** it explains the allowed characters and asks again
