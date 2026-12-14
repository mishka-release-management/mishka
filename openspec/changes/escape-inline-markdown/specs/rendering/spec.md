# Spec Delta

## ADDED Requirements

### Requirement: Inline markdown is escaped

Rendered text from GitHub data SHALL show as plain text: links, images, emphasis, code and issue references in it are not interpreted.

#### Scenario: Title with a link
- **GIVEN** a pull request titled "Fix [login](https://evil.example) for #12"
- **WHEN** the testing section renders
- **THEN** the title shows as written, with no link and no reference to issue 12

#### Scenario: Title with emphasis and code
- **GIVEN** a commit titled "Use *fast* path in `parse_v2`"
- **WHEN** a section renders it
- **THEN** it shows as written, with no emphasis and no code span
