# Design

## Context

The MVP spec ("Section markers"):

```markdown
<!-- mishka:begin precheck:api -->
- [x] <!-- mishka:item precheck:api:migrations --> Migrations reviewed (2 files)
<!-- mishka:end precheck:api -->
```

Mishka owns only what lies between its markers. The spec puts rendering under `core/render/`. Bodies edited in GitHub's web editor come back with CRLF line endings, so the parser can't assume LF.

## Goals / Non-Goals

**Goals:**

- Text outside the section being written never changes, proven by a property test.
- Damage is detected before any write and named.

**Non-Goals:**

- Item markers and checkbox state (#38).
- Templates (#28).

## Decisions

### Marker grammar

- Begin: `<!-- mishka:begin <id> -->`, end: `<!-- mishka:end <id> -->`. Each marker must be on a line of its own; surrounding spaces on the line are allowed.
- A section ID matches `^[A-Za-z0-9._-]+(:[A-Za-z0-9._-]+)*$`, such as `precheck:api` or `deploy:uat`. The writer throws on any other ID before reading the body. Repo names in `mishka.yml` that don't fit this are a problem for the callers that build IDs; this change only enforces the rule.
- A line that starts like a begin or end marker but fails this grammar is damage, not human text: different spacing or capitals, a tab, text after the marker or a bad ID. Reading it as human text would make the next write add a second copy of the section. The loose match is roughly `^\s*<!--\s*mishka\s*:\s*(begin|end)\b.*-->`, ignoring case. A marker mentioned later in a line, after other text, stays human text.
- A section's content is everything after the begin line's line ending up to the start of the end line.

### API, in `packages/core/src/render/sections.ts`

- `parseSections(body): Section[]` returns each section's `id`, `content` and character offsets, in body order. It throws `DamagedSectionError` for a malformed marker line, a begin with no end, an end with no begin, an ID that appears twice, or sections that overlap or nest. The error names the first damaged section's ID.
- `readSection(body, id): string | null`.
- `writeSection(body, id, content, { order }): string`:
  - When the section exists, only its content is replaced.
  - When it doesn't, the new section is inserted right after the closest existing section that comes before it in `order`. If there is none, it goes right before the closest one that comes after it. If none of `order` exists in the body, it is appended at the end, after one blank line.
  - A section whose ID is not in `order` has no template position, so it is appended at the end.
  - Content that holds a marker line, well formed or malformed, is refused with an error. Writing it would damage the body for every later write.
  - `order` is the list of section IDs in template order. #28's templates will supply it.
  - The whole body is parsed first, so any damage anywhere refuses the write. A half-marked body is a sign that someone edited by hand, and guessing could swallow their text.

### Line endings

The writer detects the body's line ending from its first line break (CRLF or LF; LF if there is none) and uses it for the markers and for the new content's line breaks. Nothing outside the section is re-encoded.

### Property test

`fast-check` builds bodies from random human-text chunks and well-formed sections with random IDs and content, using LF or CRLF. Human text never contains a marker line. For each body, the test replaces a random subset of sections and checks that the text outside those sections is identical before and after. It runs 1,000 cases.

## Risks / Trade-offs

- [A person pastes a marker line into the body, for example in a code block] → It is parsed as a marker. If it unbalances the markers, the write is refused and named, which is safe. A balanced pasted pair would be treated as a real section; that is unlikely and documented.
- [Refusing all writes when one section is damaged] → Loud and safe. A later repair command can rebuild a section.
