/** Changed migrations: what someone has to confirm is safe to deploy. */
import { posix } from 'node:path';

import type { ChangedFile } from '../../github/adapters/compare.js';
import type { BuiltinPrecheck } from './check.js';

const MAX_LISTED = 20;

/**
 * Characters a path must not bring into the summary: a backtick ends the code span, the
 * renderer writes `&<>|@` as entities a code span would show as they are, `<` could form a
 * marker, and control, format and line characters break or disguise the line.
 */
const UNSAFE = /[`&<>|@]|[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]|[^\S ]/gu;

/** A path comes from the repo's content: percent-encoded where needed, in a code span. */
export const codePath = (path: string) => {
  const safe = path.replace(UNSAFE, (character) =>
    [...Buffer.from(character)]
      .map((byte) => `%${byte.toString(16).padStart(2, '0').toUpperCase()}`)
      .join(''),
  );
  return `\`${safe}\``;
};

/** A trailing `/` means everything under it, and a leading `./` the root they already start at. */
const normalise = (glob: string) => glob.replace(/\/+$/, '/**').replace(/^(\.\/)+/, '');

function listed({ path, status, previousPath }: ChangedFile): string {
  if (status === 'removed') return `${codePath(path)} (removed)`;
  if (previousPath !== undefined)
    return `${codePath(path)} (renamed from ${codePath(previousPath)})`;
  return codePath(path);
}

export const migrationsPrecheck: BuiltinPrecheck = {
  check: 'migrations',
  runsWhenUnchanged: false,
  async run({ repo, comparison: { files } }) {
    const globs = repo.hooks?.migrations;
    if (!globs?.length) {
      const summary = 'No migrations path is configured in .mishka.yml';
      const item = { check: 'migrations', label: 'Check for migrations' };
      return { items: [{ ...item, status: 'manual', summary, fact: 'unconfigured' }] };
    }

    // Paths in a comparison have no leading slash, so such a glob would never match anything.
    const rooted = globs.filter((glob) => normalise(glob).startsWith('/'));
    if (rooted.length > 0) {
      const item = { check: 'migrations', label: 'Migrations' };
      const summary =
        'Globs in hooks.migrations are relative to the repo root; remove the leading / from ' +
        rooted.map(codePath).join(', ');
      return { items: [{ ...item, status: 'fail', summary }] };
    }

    const patterns = globs.map(normalise);
    const isMigration = (path: string) => patterns.some((glob) => posix.matchesGlob(path, glob));
    // A rename counts from either side, so that a migration moved away is still seen.
    const matches = files
      .filter(
        ({ path, previousPath }) =>
          isMigration(path) || (previousPath !== undefined && isMigration(previousPath)),
      )
      .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));

    if (matches.length === 0) {
      const item = { check: 'migrations', label: 'Migrations' };
      return { items: [{ ...item, status: 'pass', summary: 'No migration changes' }] };
    }

    const more = matches.length - MAX_LISTED;
    const names = matches.slice(0, MAX_LISTED).map(listed).join(', ');
    const count = `${matches.length} ${matches.length === 1 ? 'file' : 'files'}`;
    return {
      items: [
        {
          check: 'migrations',
          label: 'Migrations reviewed',
          status: 'manual',
          summary: `${count}: ${names}${more > 0 ? ` and ${more} more` : ''}`,
          // Every match, not only those listed, so that any new or changed one unticks the box.
          fact: JSON.stringify(matches.map(({ path, status }) => `${status}:${path}`).sort()),
        },
      ],
    };
  },
};
