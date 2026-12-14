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

Checking against GitHub showed that more is needed. `$` is read as math even after a backslash, so it takes a word joiner on both sides. A joiner also goes into `://` and `www.` (a bare URL is linked otherwise), `GH-12`, `GHSA-`, `CVE-` and `issues/12`, `pull/12` and `discussions/12`.

URLs that Mishka links to are typed as link destinations by the renderer, no longer told apart by their shape, so a title that is only a URL is escaped like any other. Sentences that Mishka writes with code spans (precheck summaries, warnings, notes, backmerge items) keep those spans, which GitHub does not interpret, and escape the rest; text from elsewhere inside them has its backticks escaped first. Audit event prose takes the same escapes; a hook's `details` stays markdown, as the hook contract says.

**Verification:** a test-only script (`scripts/check-escape.mjs`, run by hand, not in CI) sends the rendered scenarios to GitHub's `POST /markdown` (mode `gfm`, with the context repo) and checks the HTML has no `<a`, `<img`, `<em`, `<code` or issue link. The builder runs it once and pastes the result in the PR.

## Risks / Trade-offs

- [Escaped text is noisier in the raw body] → Only the rendered issue is read by people. The raw body belongs to Mishka.
- [GitHub still links a bare commit SHA that the repository has] → It only points at that repository's own commit, and breaking it would spoil copying the SHAs that Mishka itself shows.
