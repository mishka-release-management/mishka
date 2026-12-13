/**
 * The release manifest, the one SHA per repo frozen for a release, and the hidden block in the
 * release issue body that stores it. The block is a published format: change it with care.
 */
import { z } from 'zod';
import { toConfigIssues } from '../config/errors.js';
import type { IssueRef } from '../github/adapters/issues.js';

const text = z.string().min(1);

const manifestRepo = z.strictObject({
  /** The full SHA, so tags and deploy checks compare exactly. */
  sha: z.string().regex(/^[0-9a-f]{40}$/, 'Must be a full 40-character SHA'),
  status: z.enum(['changed', 'unchanged']),
});

export const ManifestV1 = z.strictObject({
  v: z.literal(1),
  rev: z.number().int().positive(),
  /** The environment the release is currently in. */
  env: text,
  /** Keyed by the repo's `name` in `mishka.yml`, in that order. */
  repos: z.record(text, manifestRepo),
});

export type Manifest = z.infer<typeof ManifestV1>;

export class ManifestCorruptError extends Error {
  override readonly name = 'ManifestCorruptError';
  readonly issue: IssueRef;

  constructor(issue: IssueRef, reason: string) {
    super(`manifest corrupt in ${issue.repo}#${issue.number}: ${reason}`);
    this.issue = issue;
  }
}

/** One block, on one line. The serializer escapes `>`, so the JSON never holds ` -->`. */
const BLOCK = /<!-- mishka:manifest ([^\n]*?) -->/g;

/**
 * The one-line hidden block. Parsing with the schema first fixes the key order and keeps an
 * invalid manifest from ever being written.
 */
export function serializeManifest(manifest: Manifest): string {
  // A repo name or environment holding `-->` would otherwise end the HTML comment early.
  const json = JSON.stringify(ManifestV1.parse(manifest))
    .replaceAll('<', '\\u003c')
    .replaceAll('>', '\\u003e');
  return `<!-- mishka:manifest ${json} -->`;
}

/** The manifest in an issue body, or `null` when the body has no block. */
export function parseManifest(body: string, issue: IssueRef): Manifest | null {
  const [block, ...others] = body.matchAll(BLOCK);
  if (!block) return null;
  if (others.length > 0) {
    throw new ManifestCorruptError(issue, `found ${others.length + 1} manifest blocks`);
  }

  let data: unknown;
  try {
    data = JSON.parse(block[1]!);
  } catch {
    throw new ManifestCorruptError(issue, 'the block is not valid JSON');
  }

  const result = ManifestV1.safeParse(data, { reportInput: true });
  if (!result.success) {
    const reason = toConfigIssues(result.error.issues)
      .map(({ path, message }) => (path ? `${message} (at ${path})` : message))
      .join('; ');
    throw new ManifestCorruptError(issue, reason);
  }
  return result.data;
}

/**
 * Replaces the body's block in place, or puts one on the first line of a body that has none.
 * All other text is kept as it was. Parse the body first: that is what rejects a damaged one.
 */
export function writeManifest(body: string, manifest: Manifest): string {
  const block = serializeManifest(manifest);
  // A replacer function, so a `$` in the manifest is not read as a replacement pattern.
  const pattern = new RegExp(BLOCK.source);
  return pattern.test(body) ? body.replace(pattern, () => block) : `${block}\n\n${body}`;
}
