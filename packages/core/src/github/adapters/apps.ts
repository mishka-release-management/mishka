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
 * The App was made, but GitHub's answer cannot be used. It carries only the fields that are
 * safe to print and that passed their own check.
 */
export class UnusableAppError extends GitHubApiError {
  override name = 'UnusableAppError';
  readonly appId: number | undefined;
  readonly slug: string | undefined;

  constructor(message: string, app: { appId?: number | undefined; slug?: string | undefined }) {
    super(message);
    this.appId = app.appId;
    this.slug = app.slug;
  }
}

const AppId = z.number().int().positive();
/** It goes into URLs, so no dots or slashes. */
const Slug = z.string().regex(/^[A-Za-z0-9_-]+$/);
/** The App's public page. Only github.com is trusted. */
const AppPage = z.string().regex(/^https:\/\/github\.com\/apps\/[A-Za-z0-9_-]+$/);

/**
 * The parts of the conversion response Mishka keeps. The two secrets are written to an env
 * file as they are, so nothing that would need escaping there is accepted.
 */
const Conversion = z.object({
  id: AppId,
  slug: Slug,
  html_url: AppPage,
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
    const raw = (data ?? {}) as { id?: unknown; slug?: unknown; html_url?: unknown };
    throw new UnusableAppError(`GitHub's answer has no usable ${fields || 'App'}.`, {
      appId: AppId.safeParse(raw.id).data,
      slug:
        Slug.safeParse(raw.slug).data ?? AppPage.safeParse(raw.html_url).data?.split('/').at(-1),
    });
  }
  const { id, slug, html_url, pem, webhook_secret } = parsed.data;
  return { id, slug, htmlUrl: html_url, privateKey: pem, webhookSecret: webhook_secret };
}
