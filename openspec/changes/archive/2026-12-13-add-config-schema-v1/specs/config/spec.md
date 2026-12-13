# Spec Delta

## Purpose

Defines the versioned shape of Mishka's two config files, `mishka.yml` in a release meta repo and `.mishka.yml` in a service repo, how they are validated, and the JSON Schemas published so editors can autocomplete them.

## ADDED Requirements

### Requirement: Config schema

Mishka SHALL validate `mishka.yml` and `.mishka.yml` against versioned schemas and SHALL return typed config when a file is valid.

#### Scenario: Valid central config
- **GIVEN** a mishka.yml matching the example in the MVP spec
- **WHEN** it is parsed with the v1 schema
- **THEN** parsing succeeds and returns typed config
- **AND** omitted optional keys take their documented defaults: `release.id` is "rel/{version}" and `release.rc_tags` is false

#### Scenario: Valid repo config
- **GIVEN** a .mishka.yml matching the example in the MVP spec
- **WHEN** it is parsed with the v1 repo schema
- **THEN** parsing succeeds and returns typed config with migrations "db/migrations/**" and env schema ".env.example"

### Requirement: Config version

Every config file SHALL declare `version`, and Mishka SHALL reject any version it does not support before validating the rest of the file.

#### Scenario: Unsupported version
- **GIVEN** a mishka.yml with "version: 2"
- **WHEN** it is parsed
- **THEN** parsing fails with "Unsupported config version 2; this Mishka supports version 1"

#### Scenario: Missing version
- **GIVEN** a .mishka.yml with no "version" key
- **WHEN** it is parsed
- **THEN** parsing fails with an error that names the missing "version" key

### Requirement: Strict keys

Mishka SHALL treat any key that the schema does not define as an error, at every level of both files, and SHALL name the key and its path in the error.

#### Scenario: Unknown top-level key
- **GIVEN** a mishka.yml with the top-level key "enviroments"
- **WHEN** it is parsed
- **THEN** parsing fails with an error naming "enviroments"

#### Scenario: Unknown nested key
- **GIVEN** a .mishka.yml whose "hooks" contains the key "migratons"
- **WHEN** it is parsed
- **THEN** parsing fails with an error naming "migratons" and the path "hooks"

### Requirement: Gates and deploy order

`mishka.yml` SHALL accept `signoff` gates with approvers and `command` gates with a command and label, and SHALL accept a `deploy_order` whose entries are repo names or lists of repo names that deploy in parallel.

#### Scenario: Parallel deploy group
- **GIVEN** a mishka.yml with deploy_order ["api", ["web", "worker"]] and repos api, web and worker
- **WHEN** it is parsed
- **THEN** parsing succeeds and the deploy order has two steps, the second holding "web" and "worker"

#### Scenario: Unknown repo in deploy order
- **GIVEN** a mishka.yml whose deploy_order names "billing", which is not in repos
- **WHEN** it is parsed
- **THEN** parsing fails with an error naming "billing" and the path "deploy_order"

#### Scenario: Unknown gate type
- **GIVEN** a mishka.yml with a gate of type "timer"
- **WHEN** it is parsed
- **THEN** parsing fails with an error that lists the allowed gate types "signoff" and "command"

#### Scenario: Duplicate repo name
- **GIVEN** a mishka.yml that lists two repos named "api"
- **WHEN** it is parsed
- **THEN** parsing fails with an error naming the duplicate "api"

### Requirement: Published JSON Schemas

Mishka SHALL generate JSON Schemas for both files from the same schemas it validates with, and they SHALL accept the same documents.

#### Scenario: JSON Schema generation
- **WHEN** I run "pnpm schemas"
- **THEN** schemas/mishka.schema.json and schemas/mishka-repo.schema.json are written
- **AND** both validate the example files from the spec

#### Scenario: JSON Schemas are up to date
- **GIVEN** a schema change without regenerated JSON Schemas
- **WHEN** the unit tests run
- **THEN** a test fails because the committed JSON Schemas differ from the generated ones
