/** The OAuth scopes a classic token needs to set the sandbox up. */
export const SANDBOX_SCOPES = ['repo', 'workflow', 'admin:org', 'project'] as const;

/**
 * The scopes the token lacks. `scopes` is what GitHub reported for a classic token; a token
 * that reports none is a fine-grained or App token, which is not judged here.
 */
export function missingSandboxScopes(scopes: string[] | undefined): string[] {
  if (!scopes) return [];
  return SANDBOX_SCOPES.filter((scope) => !scopes.includes(scope));
}
