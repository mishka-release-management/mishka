/** Shared by the manifest and the audit events, so the two published formats agree on a SHA. */
import { z } from 'zod';

/** The full SHA, so tags and deploy checks compare exactly. */
export const FullSha = z.string().regex(/^[0-9a-f]{40}$/, 'Must be a full 40-character SHA');
