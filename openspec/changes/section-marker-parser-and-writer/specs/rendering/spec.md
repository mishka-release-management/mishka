# Spec Delta

## Purpose

Defines how Mishka writes its own content into issue bodies that people also edit: which parts it owns, how it finds them and how it changes them without touching anything else.

## ADDED Requirements

### Requirement: Section markers

Mishka SHALL change only content between its own section markers.

#### Scenario: Replace one section
- **GIVEN** an issue body with sections "precheck:api" and "precheck:web" and human text between them
- **WHEN** section "precheck:api" is replaced
- **THEN** "precheck:web" and all human text are byte-for-byte unchanged

#### Scenario: Section missing
- **GIVEN** an issue body without section "precheck:worker"
- **WHEN** section "precheck:worker" is written
- **THEN** it is appended at its template position and nothing else changes

#### Scenario: Damaged markers
- **GIVEN** a body with a "begin" marker for "precheck:api" but no "end" marker
- **WHEN** the section is written
- **THEN** the write is refused with a "damaged section" error naming it

#### Scenario: Property test
- **GIVEN** 1,000 randomly generated bodies mixing sections and human text
- **WHEN** random sections are replaced
- **THEN** text outside the replaced sections never changes

#### Scenario: Windows line endings
- **GIVEN** an issue body saved from the GitHub web editor with CRLF line endings
- **WHEN** one of its sections is replaced
- **THEN** every line outside the section keeps its CRLF ending

#### Scenario: Malformed marker line
- **GIVEN** a body with a line that looks like a section marker but is not one, such as "<!--mishka:begin precheck:api-->"
- **WHEN** a section is written
- **THEN** the write is refused with a "damaged section" error

#### Scenario: Content holds a marker line
- **GIVEN** new content for a section that includes a marker line
- **WHEN** the section is written
- **THEN** the write is refused

#### Scenario: Section not in the order
- **GIVEN** a section ID that is not in the template order and not in the body
- **WHEN** the section is written
- **THEN** it is appended at the end and nothing else changes
