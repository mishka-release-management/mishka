# Proposal

Issue: #27

## Why

People write in release issues: notes, links, questions. Mishka regenerates its own parts of the same body on every `open`, `refresh` and `sync`. It must be able to rewrite its sections without ever changing a byte of what people wrote around them.

## What Changes

- Add a parser for Mishka's section markers, `<!-- mishka:begin <id> -->` and `<!-- mishka:end <id> -->`, that lists the sections in a body and reads one.
- Add a writer that replaces one section's content, or inserts a missing section at its position in the template order, leaving everything else byte for byte.
- Refuse any write to a body with damaged markers, with a "damaged section" error that names the section.

## Capabilities

### New Capabilities

- `rendering`: how Mishka writes its content into issue bodies. This change adds section markers; templates (#28) and checkbox state (#38) extend it.

### Modified Capabilities

None.

## Out of scope

- Item markers (`<!-- mishka:item ... -->`) and keeping checkbox state across renders (#38).
- Templates and what goes inside a section (#28).
- Reading or writing the issue itself: callers use the issues adapter (#20) and pass the body in.

## Impact

- New `packages/core/src/render/sections.ts`, exported from `@mishka/core`.
- New dev dependency `fast-check` in `@mishka/core` for the property test.
