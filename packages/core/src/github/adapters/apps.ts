import { z } from 'zod';
import type { GitHubClient } from '../client.js';
import { GitHubApiError } from '../errors.js';

/** A GitHub App made from a manifest. `privateKey` and `webhookSecret` are secrets. */
export interface CreatedApp {
  id: number;
  slug: string;
  htmlUrl: string;
  privateKey: string;
  webhookSecret: string;
}

/**
 * The parts of the conversion response Mishka keeps. The two secrets are written to an env
 * file as they are, so nothing that would need escaping there is accepted.
 */
const Conversion = z.object({
  id: z.number().int().positive(),
  slug: z.string().regex(/^[A-Za-z0-9_.-]+$/),
  html_url: z.url({ protocol: /^https$/ }),
  pem: z
    .string()
    .regex(
      /^-----BEGIN [A-Z ]*PRIVATE KEY-----\r?\n[A-Za-z0-9+/=\r\n]+-----END [A-Z ]*PRIVATE KEY-----\s*$/,
    ),
  webhook_secret: z.string().regex(/^[^\s"'`#\\$]+$/),
});

/**
 * Exchanges the code GitHub's manifest flow returns for the App's credentials. It needs no
 * token. The code and the response are secrets, so neither appears in an error.
 */
export async function createAppFromManifest(
  client: GitHubClient,
  code: string,
): Promise<CreatedApp> {
  let data: unknown;
  try {
    ({ data } = await client.rest.apps.createFromManifest({ code }));
  } catch (error) {
    // The original message is dropped: it can quote the request, and so the code.
    const status = error instanceof GitHubApiError ? error.status : undefined;
    throw new GitHubApiError(
      `GitHub did not exchange the manifest code${status ? ` (HTTP ${status})` : ''}.`,
      status ? { status } : {},
    );
  }

  const parsed = Conversion.safeParse(data);
  if (!parsed.success) {
    // Field names only, never their values.
    const fields = parsed.error.issues.map((issue) => issue.path.join('.')).join(', ');
    throw new GitHubApiError(`GitHub's answer has no usable ${fields || 'App'}.`);
  }
  const { id, slug, html_url, pem, webhook_secret } = parsed.data;
  return { id, slug, htmlUrl: html_url, privateKey: pem, webhookSecret: webhook_secret };
}
