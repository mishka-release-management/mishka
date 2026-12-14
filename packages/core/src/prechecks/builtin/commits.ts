/** Commits ahead: what the repo brings to the release. */
import { worded } from '../../render/inline.js';
import type { BuiltinPrecheck } from './check.js';

/**
 * A branch name as part of a URL path. Its slashes stay; anything that would change where the
 * URL points, or end a markdown link, is encoded.
 */
export const refPath = (ref: string) =>
  ref
    .split('/')
    .map((part) =>
      encodeURIComponent(part).replace(/[()]/g, (bracket) => (bracket === '(' ? '%28' : '%29')),
    )
    .join('/');

export const commitsPrecheck: BuiltinPrecheck = {
  check: 'commits',
  runsWhenUnchanged: true,
  async run({ repo, sha, comparison: { aheadBy } }) {
    const item = { check: 'commits', label: 'Commits ahead', status: 'pass' as const };
    if (aheadBy === 0) {
      const said = worded(
        (theirs) => `No commits ahead of ${theirs(repo.target)}; nothing to deploy`,
      );
      return { items: [{ ...item, ...said }] };
    }
    return {
      items: [
        {
          ...item,
          summary: `${aheadBy} ${aheadBy === 1 ? 'commit' : 'commits'} ahead`,
          url: `https://github.com/${repo.repo}/compare/${refPath(repo.target)}...${sha}`,
        },
      ],
    };
  },
};
