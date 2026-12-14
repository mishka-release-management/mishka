# Spec Delta

## ADDED Requirements

### Requirement: Bot login in config

mishka.yml SHALL accept the App's bot login so the CLI trusts its events.

#### Scenario: CLI reads bot events
- **GIVEN** mishka.yml names the bot "acme-mishka[bot]"
- **WHEN** I run "mishka log"
- **THEN** events posted by acme-mishka[bot] are listed
