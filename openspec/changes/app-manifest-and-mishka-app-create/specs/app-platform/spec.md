# Spec Delta

## Purpose

Defines the Mishka GitHub App that each organization registers and hosts itself: what it may access, which events it receives and how it is created.

## ADDED Requirements

### Requirement: App permissions

The App manifest SHALL request exactly the permissions and events the MVP spec lists, and nothing else.

#### Scenario: Permissions match the spec
- **GIVEN** app-manifest.yml
- **THEN** it requests exactly the six permissions and five events listed in the spec

#### Scenario: Manifest file is generated
- **GIVEN** the manifest defined in core
- **WHEN** the generated app-manifest.yml is compared with it
- **THEN** they match
