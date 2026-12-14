/**
 * Env keys: which keys the release adds to or removes from the repo's env schema file. Such a
 * file can hold real secrets, so only key names ever leave this module, in results and errors
 * alike.
 */
import { getFileText } from '../../github/adapters/contents.js';
import type { BuiltinPrecheck, PrecheckItem } from './check.js';

const ASSIGNMENT = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_.]*)\s*=\s*(.*)$/;

/** Matches the rest of a quoted value, up to and including its closing quote. */
const CLOSING_QUOTE: Record<string, RegExp> = {
  '"': /^(?:\\.|[^\\"])*"/,
  "'": /^(?:\\.|[^\\'])*'/,
  '`': /^(?:\\.|[^\\`])*`/,
};

/**
 * The keys of a dotenv file. A quoted value or a PEM block can run over several lines, and a
 * line inside one, such as padded base64, can look like a key. Those lines are skipped, so that
 * part of a value is never taken for a key.
 *
 * @throws Error when such a value never ends, since the keys after it cannot be told apart.
 */
function envKeys(text: string, file: string): Set<string> {
  const keys = new Set<string>();
  /** The multi-line value being skipped: what ends it, and the line it starts on. */
  let open: { end: RegExp; line: number } | undefined;

  for (const [index, line] of text.split(/\r\n|\r|\n/).entries()) {
    if (open) {
      if (open.end.test(line)) open = undefined;
      continue;
    }
    if (/^\s*#/.test(line)) continue;

    const [, key, value = ''] = ASSIGNMENT.exec(line) ?? [];
    if (key !== undefined) keys.add(key);

    const quoted = CLOSING_QUOTE[value.charAt(0)];
    if (quoted) {
      if (!quoted.test(value.slice(1))) open = { end: quoted, line: index + 1 };
    } else if (line.includes('-----BEGIN ') && !line.includes('-----END ')) {
      open = { end: /-----END /, line: index + 1 };
    }
  }

  if (open) {
    throw new Error(
      `Line ${open.line} of ${file} starts a value that never ends, so its keys cannot be read`,
    );
  }
  return keys;
}

const onlyIn = (keys: Set<string>, others: Set<string>) =>
  [...keys].filter((key) => !others.has(key)).sort();

const listed = (keys: string[]) => keys.map((key) => `\`${key}\``).join(', ');

/**
 * A configured path as a markdown code span. Characters that could end the span, or that the
 * issue renderer rewrites, are percent-encoded.
 */
const codePath = (path: string) =>
  `\`${path.replace(/[`<>|&@\p{Cc}\p{Zl}\p{Zp}]/gu, encodeURIComponent)}\``;

export const envKeysPrecheck: BuiltinPrecheck = {
  check: 'env',
  runsWhenUnchanged: false,
  async run({ client, repo, sha, comparison: { mergeBase, files } }) {
    const unchanged: PrecheckItem = {
      check: 'env',
      label: 'Env keys',
      status: 'pass',
      summary: 'No env key changes',
    };
    const configured = repo.hooks?.env_schema;
    if (configured === undefined) {
      return {
        items: [
          {
            check: 'env',
            label: 'Check for new env keys',
            status: 'manual',
            summary: 'No env schema file is configured in .mishka.yml',
            fact: 'unconfigured',
          },
        ],
      };
    }

    // GitHub lists paths from the repo root, with no leading "./" or "/".
    const path = configured.replace(/^(?:\.?\/)+/, '');
    const textAt = (ref: string) => getFileText(client, { repo: repo.repo, path, ref });
    if (!files.some((file) => file.path === path || file.previousPath === path)) {
      // A mistyped path is never among the changed files, and must not pass as "no changes".
      if ((await textAt(sha)) !== null) return { items: [unchanged] };
      const summary = `Env schema file ${codePath(path)} not found at ${sha.slice(0, 7)}`;
      return { items: [{ check: 'env', label: 'Env keys', status: 'warn', summary }] };
    }

    const keysAt = async (ref: string) => envKeys((await textAt(ref)) ?? '', `${path} at ${ref}`);
    const before = await keysAt(mergeBase);
    const after = await keysAt(sha);
    const added = onlyIn(after, before);
    const removed = onlyIn(before, after);
    if (added.length === 0 && removed.length === 0) return { items: [unchanged] };

    const summary = [
      added.length > 0 ? `Added: ${listed(added)}.` : '',
      removed.length > 0 ? `Removed: ${listed(removed)}.` : '',
    ];
    return {
      items: [
        {
          check: 'env',
          label: 'New env keys configured',
          status: 'manual',
          summary: summary.filter(Boolean).join(' '),
          // A further key changes the fact, which unticks the box.
          fact: [...added.map((key) => `+${key}`), ...removed.map((key) => `-${key}`)].join(' '),
        },
      ],
    };
  },
};
