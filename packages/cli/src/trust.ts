/** Whose audit events count, as the CLI sees it. It acts as the user, so only owners. */
import {
  isOwner,
  trustFrom,
  viewerLogin,
  type CentralConfig,
  type GitHubClient,
  type IgnoredComment,
} from '@mishka-release/core';
import { UsageError } from './errors.js';
import { printableLine, type Output } from './output.js';

export function warnIgnored(output: Output, ignored: readonly IgnoredComment[]): void {
  for (const { author, url, reason } of ignored) {
    const why =
      reason === 'edited'
        ? `posted by @${author} and edited afterwards, so it cannot be trusted`
        : `posted by @${author}, who is not a release owner`;
    output.fail(printableLine(`Warning: Ignored an audit event ${why}: ${url}`));
  }
}

/**
 * The token's login, for a command that posts audit events to call before it writes anything.
 *
 * @throws UsageError when that user is not a release owner, so the events would be ignored.
 */
export async function requireOwner(
  client: GitHubClient,
  config: Pick<CentralConfig, 'release'>,
): Promise<string> {
  const login = await viewerLogin(client);
  if (isOwner(login, trustFrom(config))) return login;
  throw new UsageError(
    `@${login} is not in release.owners in mishka.yml, so events it posts would be ignored. ` +
      'Add it there first.',
  );
}
