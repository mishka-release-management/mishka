/** Backmerge detection: what is on the target branch that the release would undo. */
import { compareRefs, type ComparedCommit } from '../../github/adapters/compare.js';
import { literal } from '../../render/inline.js';
import type { BuiltinPrecheck } from './check.js';
import { refPath } from './commits.js';

/** The most commits a summary names. */
const LISTED = 10;

const describe = ({ sha, message }: ComparedCommit) =>
  `\`${sha.slice(0, 7)}\` ${literal(message.split(/[\r\n]/, 1)[0]!.trim())}`.trim();

export const backmergePrecheck: BuiltinPrecheck = {
  check: 'backmerge',
  // A hotfix matters even when the repo deploys nothing.
  runsWhenUnchanged: true,
  async run({ client, repo, sha, comparison, at, actor }) {
    const passed = (summary: string) => ({
      items: [{ check: 'backmerge', label: 'Backmerge', status: 'pass' as const, summary }],
    });
    const nothing = `Nothing to merge back from ${literal(repo.target)}`;
    if (comparison.behindBy === 0) return passed(nothing);

    // The other way round: the commits of the target that the frozen SHA lacks, oldest first.
    const { commits, files } = await compareRefs(client, {
      repo: repo.repo,
      base: sha,
      head: repo.target,
    });
    // The target can move between the two calls, and no longer be ahead.
    if (commits.length === 0) return passed(nothing);
    // Merging the source into the target leaves commits that change nothing the source lacks.
    if (files.length === 0) {
      return passed(`Only merge commits on ${literal(repo.target)}; nothing to merge back`);
    }

    const shas = commits.map((commit) => commit.sha);
    const count = `${commits.length} ${commits.length === 1 ? 'commit' : 'commits'}`;
    const listed = commits.slice(0, LISTED).map(describe).join(', ');
    const rest = commits.length > LISTED ? `, and ${commits.length - LISTED} more` : '';
    return {
      items: [
        {
          check: 'backmerge',
          label: 'Backmerge required',
          status: 'manual',
          summary: `${count} on ${literal(repo.target)} missing from ${literal(repo.source)}: ${listed}${rest}`,
          // A new hotfix changes the fact, which unticks the box.
          fact: [...shas].sort().join(','),
          url: `https://github.com/${repo.repo}/compare/${sha}...${refPath(repo.target)}`,
        },
      ],
      events: [
        {
          v: 1,
          type: 'backmerge.required',
          repo: repo.name,
          commits: shas,
          at,
          ...(actor !== undefined && { actor }),
        },
      ],
    };
  },
};
