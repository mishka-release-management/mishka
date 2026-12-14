/**
 * Version 1 of the command hook contract: what Mishka sends a hook, and what it reads back.
 * A published contract that other people's code depends on: change it with care.
 */
import { z } from 'zod';
import { publishedJsonSchemas } from '../config/json-schema.js';
import { FullSha } from '../state/sha.js';

const text = z.string().min(1);

export const HookInputV1 = z.strictObject({
  contract: z.literal(1),
  release: z.strictObject({
    version: text,
    id: text,
    /** The release issue number. */
    issue: z.number().int().positive(),
  }),
  stage: z.enum(['precheck', 'gate']),
  environment: text,
  repo: z.strictObject({ name: text, full_name: text }),
  base: FullSha,
  head: FullSha,
  manifest_rev: z.number().int().positive(),
  changed_files: z.array(z.string()),
});

export const HookResultV1 = z.strictObject({
  status: z.enum(['pass', 'fail', 'warn', 'manual']),
  summary: z.string().regex(/\S/, 'Must not be blank'),
  /** Markdown. */
  details: z.string().optional(),
  // The regex repeats the protocol because JSON Schema does not get it from `protocol`.
  links: z
    .array(
      z
        .url({ protocol: /^https?$/ })
        .regex(/^https?:\/\//)
        .meta({ format: 'uri' }),
    )
    .optional(),
});

export type HookInput = z.infer<typeof HookInputV1>;
export type HookResult = z.infer<typeof HookResultV1>;

/** `value` as a hook input. The error names each field that breaks the contract. */
export function parseHookInput(value: unknown): HookInput {
  const parsed = HookInputV1.safeParse(value);
  if (!parsed.success) throw new Error(z.prettifyError(parsed.error));
  return parsed.data;
}

/** The published hook contract JSON Schemas, keyed by file name under `schemas/`. */
export function hookJsonSchemas(): Record<string, string> {
  return publishedJsonSchemas({
    'hook-input.schema.json': HookInputV1,
    'hook-result.schema.json': HookResultV1,
  });
}
