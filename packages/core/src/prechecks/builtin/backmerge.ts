/** Backmerge detection: what is on the target branch that the release would undo. */
import { compareRefs, type ComparedCommit } from '../../github/adapters/compare.js';
import { worded } from '../../render/inline.js';
import type { BuiltinPrecheck } from './check.js';
import { refPath } from './commits.js';

/** The most commits a summary names. */
const LISTED = 10;

const describe = ({ sha, message }: ComparedCommit, theirs: (text: string) => string) =>
  `\`${sha.slice(0, 7)}\` ${theirs(message.split(/[\r\n]/, 1)[0]!.trim())}`.trim();

export const backmergePrecheck: BuiltinPrecheck = {
  check: 'backmerge',
  // A hotfix matters even when the repo deploys nothing.
  runsWhenUnchanged: true,
  async run({ client, repo, sha, comparison, at, actor }) {
    const passed = (said: ReturnType<typeof worded>) => ({
      items: [{ check: 'backmerge', label: 'Backmerge', status: 'pass' as const, ...said }],
    });
    const nothing = worded((theirs) => `Nothing to merge back from ${theirs(repo.target)}`);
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
      return passed(
        worded((theirs) => `Only merge commits on ${theirs(repo.target)}; nothing to merge back`),
      );
    }

    const shas = commits.map((commit) => commit.sha);
    const count = `${commits.length} ${commits.length === 1 ? 'commit' : 'commits'}`;
    const rest = commits.length > LISTED ? `, and ${commits.length - LISTED} more` : '';
    return {
      items: [
        {
          check: 'backmerge',
          label: 'Backmerge required',
          status: 'manual',
          ...worded((theirs) => {
            const listed = commits.slice(0, LISTED).map((commit) => describe(commit, theirs));
            const where = `${theirs(repo.target)} missing from ${theirs(repo.source)}`;
            return `${count} on ${where}: ${listed.join(', ')}${rest}`;
          }),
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
