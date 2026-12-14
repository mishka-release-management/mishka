# Design

## Context

The `render.ts` escape (#28, #35) runs on every GitHub-sourced string before mustache writes it into a section.

## Goals / Non-Goals

**Goals:**

- What a person typed in a title is what the release issue shows.

**Non-Goals:**

- See proposal.

## Decisions

Use a backslash before each of `\ [ ] ( ) ! \` * _ ~ < >` (CommonMark escapes all ASCII punctuation this way). Keep the existing entity encoding for `& |` and the `@` neutralising. For `#` followed by a digit, insert a zero-width word joiner (`#&#8288;12`), because GitHub autolinks issue references after markdown rendering and a backslash may not stop that.

**Verification:** a test-only script (`scripts/check-escape.mjs`, run by hand, not in CI) sends the rendered scenarios to GitHub's `POST /markdown` (mode `gfm`, with the context repo) and checks the HTML has no `<a`, `<img`, `<em`, `<code` or issue link. The builder runs it once and pastes the result in the PR.

## Risks / Trade-offs

- [Escaped text is noisier in the raw body] → Only the rendered issue is read by people. The raw body belongs to Mishka.
