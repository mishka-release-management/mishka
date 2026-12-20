# Spec Delta

## ADDED Requirements

### Requirement: Executables come from PATH only

The CLI SHALL run git with a working directory outside the checkout (using `git -C <dir>`), and SHALL never resolve an executable from the checkout itself.

#### Scenario: Planted git.exe
- **GIVEN** the meta repo checkout contains a file named git.exe
- **WHEN** I run "mishka status" on Windows
- **THEN** the git from PATH runs and the planted file never does
