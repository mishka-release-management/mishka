# Design

## Context

A gate's effective ID is its `id` or a default derived from its type, computed in the gate model (#44). #108 added `idPart` and its message.

## Goals / Non-Goals

**Goals:**

- Any config that validates can be read without throwing.

**Non-Goals:**

- See proposal.

## Decisions

1. Add a `superRefine` on each environment that computes effective gate IDs with the same function the gate model uses, and reports the second occurrence at its path: `duplicate gate id "signoff"; give one of them an explicit id`.
2. In init's prompts, validate input with the `idPart` regex and its message, and re-ask. Non-interactive flags fail with the same message.

## Risks / Trade-offs

- [The default-ID function drifts between validation and the model] → Both import one exported function.
