# Design

## Context

Section and item IDs are validated in the markers module (#27). The config schema (#14) uses a non-empty `text` type for names.

## Goals / Non-Goals

**Goals:**

- A name that passes validation always renders.

**Non-Goals:**

- See proposal.

## Decisions

Add `idPart = z.string().regex(/^[A-Za-z0-9._-]+$/, 'use only letters, digits, ".", "_" and "-"')`. Use it for `repos[].name`, `environments[].name`, gate `id` and central precheck `id`; precheck IDs keep their kebab-case rule from #125 as well. Export the regex from the markers module and reuse it, so the two rules can't drift apart. Regenerate `schemas/`. Update any fixture that uses a now-invalid name.

## Risks / Trade-offs

- [Teams with spaces in names] → They get a clear error before anything is written.
