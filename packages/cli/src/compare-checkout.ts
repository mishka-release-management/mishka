/**
 * Compares a git checkout with the files of a commit, by git's object IDs. The checkout is not
 * trusted: its own config, attributes and index must not get to run a program or hide a change.
 */
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { constants, existsSync } from 'node:fs';
import { open, readdir, readFile, readlink } from 'node:fs/promises';
import { dirname, join, posix, resolve } from 'node:path';
import type { TreeEntry } from '@mishka-release/core';

const SAFE = [
  // The files are the ones here, whatever `core.worktree` says.
  '--work-tree=.',
  '--no-replace-objects',
  ...[
    'core.fsmonitor=false',
    'core.hooksPath=/dev/null',
    // Each of these can make git overlook an edit, or refuse to hash a file.
    'core.ignoreStat=false',
    'core.checkStat=default',
    'core.trustctime=true',
    'core.safecrlf=false',
  ].flatMap((setting) => ['-c', setting]),
];

const DIFF = ['diff', '--quiet', '--no-ext-diff', '--no-textconv', '--ignore-submodules=all'];

/** Standard output of git in `directory`. Rejects when git fails, `code` being its exit code. */
export function git(directory: string, args: string[], input?: Buffer): Promise<string> {
  const options = {
    cwd: directory,
    // A missing object of a partial clone is not fetched: that runs the remote's transport.
    env: { ...process.env, GIT_NO_LAZY_FETCH: '1' },
    maxBuffer: 64 * 1024 * 1024,
  };
  return new Promise((done, fail) => {
    const child = execFile('git', [...SAFE, ...args], options, (error, stdout) => {
      if (error) fail(error);
      else done(stdout);
    });
    // Git can stop before it has read all of it; its exit code says what went wrong.
    child.stdin?.on('error', () => {});
    child.stdin?.end(input);
  });
}

const nulSeparated = (output: string) => output.split('\0').filter(Boolean);

/**
 * Settings that make reading the worktree run a program, or take attributes from outside the
 * reviewed files. The user's own config may hold them; the checkout's may not.
 */
const UNSAFE_KEY =
  /^(filter\..*\.(clean|smudge|process)|lfs\.extension\..*|core\.attributesfile|attr\.tree|hook\..*\.command|extensions\.partialclone|remote\..*\.promisor)$/i;

async function unsafeSetting(directory: string): Promise<string | undefined> {
  const listed = nulSeparated(
    await git(directory, ['config', '--includes', '--show-scope', '-z', '--list']),
  );
  // Scope and `key\nvalue` take turns.
  for (let index = 0; index < listed.length; index += 2) {
    const scope = listed[index];
    const key = listed[index + 1]!.split('\n')[0]!;
    if ((scope === 'local' || scope === 'worktree') && UNSAFE_KEY.test(key)) return key;
  }
  return undefined;
}

/** The SHA git gives a file with this content. */
const blobSha = (content: Buffer) =>
  createHash('sha1').update(`blob ${content.length}\0`).update(content).digest('hex');

/**
 * As `blobSha`, after the line ending and LFS conversions that apply to `path`. Git is handed
 * the bytes, so it converts what was read here and does not open the file again.
 */
const convertedSha = async (directory: string, path: string, content: Buffer) =>
  (await git(directory, ['hash-object', '--stdin', `--path=${path}`], content)).trim();

// Neither is defined on Windows. Without the second, opening a FIFO waits for a writer.
const NOFOLLOW = constants.O_NOFOLLOW ?? 0;
const NONBLOCK = constants.O_NONBLOCK ?? 0;

/**
 * What is at `file`: a symlink's target, or a file's content, read through one handle so that
 * it cannot be swapped in between. Undefined for anything else, such as a directory or a FIFO.
 */
async function readEntry(
  file: string,
): Promise<{ link: Buffer } | { content: Buffer } | undefined> {
  // Without O_NOFOLLOW `open` would follow a link; `readlink` fails on anything else.
  if (!NOFOLLOW) {
    const link = await readlink(file, 'buffer').catch(() => undefined);
    if (link) return { link };
  }
  let handle;
  try {
    handle = await open(file, constants.O_RDONLY | NOFOLLOW | NONBLOCK);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ELOOP') throw error;
    return { link: await readlink(file, 'buffer') };
  }
  try {
    if (!(await handle.stat()).isFile()) return undefined;
    return { content: await handle.readFile() };
  } finally {
    await handle.close();
  }
}

/**
 * The entries whose file on disk is not the one in the tree. This does not rely on the index,
 * whose cached file times can be forged, or on the local copy of the reviewed object.
 */
async function changedFiles(directory: string, tree: TreeEntry[]): Promise<string[]> {
  const changed: string[] = [];
  const converted: (TreeEntry & { content: Buffer })[] = [];
  let special = false;
  // One at a time: opening every file at once can run out of file descriptors.
  for (const entry of tree) {
    const { path, mode, sha } = entry;
    if (mode === '160000') continue;
    try {
      const found = await readEntry(join(directory, path));
      if (!found) {
        special = true;
        changed.push(path);
      } else if ('link' in found) {
        if (mode !== '120000' || blobSha(found.link) !== sha) changed.push(path);
      } else if (blobSha(found.content) !== sha) {
        converted.push({ ...entry, content: found.content });
      }
    } catch {
      changed.push(path);
    }
  }
  // Git reads `.gitattributes` to convert, and would wait for good on one that is a FIFO.
  if (special) return changed;
  for (const { path, sha, content } of converted) {
    if ((await convertedSha(directory, path, content)) !== sha) changed.push(path);
  }
  return changed;
}

/** How many files a message names. */
const NAMED = 5;

function named(paths: string[]): string {
  const more = paths.length > NAMED ? ` and ${paths.length - NAMED} more` : '';
  return `${paths.slice(0, NAMED).join(', ')}${more}`;
}

/** A `.gitattributes` that applies to a reviewed file but is not reviewed itself. */
function unreviewedAttributes(directory: string, tree: TreeEntry[]): string[] {
  const reviewed = new Set(tree.map(({ path }) => path));
  const folders = new Set(['.']);
  for (const { path } of tree) {
    for (let folder = dirname(path); folder !== '.'; folder = dirname(folder)) folders.add(folder);
  }
  return [...folders]
    .map((folder) => posix.join(folder, '.gitattributes'))
    .filter((path) => !reviewed.has(path) && existsSync(join(directory, path)));
}

async function compare(
  directory: string,
  tree: TreeEntry[],
  where: string,
): Promise<string | undefined> {
  const setting = await unsafeSetting(directory);
  if (setting) {
    return `The checkout's own git config sets ${setting}, which can hide a change: remove it.`;
  }
  const local = (await git(directory, ['rev-parse', '--git-path', 'info/attributes'])).trim();
  const attributes = await readFile(resolve(directory, local), 'utf8').catch(() => '');
  if (attributes.split('\n').some((line) => /^\s*[^#\s]/.test(line))) {
    return `${local} sets attributes that are not reviewed, which can hide a change: empty it.`;
  }
  const extra = unreviewedAttributes(directory, tree);
  if (extra.length > 0) {
    return `${named(extra)} is not on ${where}, and can hide a change: remove it.`;
  }
  // Before any `diff`: looking into a submodule would run what its own config says.
  for (const { path, mode } of tree) {
    if (mode !== '160000') continue;
    const inside = await readdir(join(directory, path)).catch(() => []);
    if (inside.length > 0) {
      return `${path} is a checked out submodule, which cannot be compared with ${where}.`;
    }
  }
  // "h" is assume-unchanged and "S" skip-worktree: git does not look at such a file.
  const hidden = nulSeparated(await git(directory, ['ls-files', '-v', '-z']))
    .filter((line) => /^[a-zS] /.test(line))
    .map((line) => line.slice(2));
  if (hidden.length > 0) {
    return `${named(hidden)} is marked assume-unchanged or skip-worktree: clear the mark.`;
  }

  const expected = new Map(tree.map(({ path, mode, sha }) => [path, `${mode} ${sha} 0`]));
  const changed = new Set<string>();
  const indexed = new Set<string>();
  for (const line of nulSeparated(await git(directory, ['ls-files', '-s', '-z']))) {
    const tab = line.indexOf('\t');
    const path = line.slice(tab + 1);
    indexed.add(path);
    if (expected.get(path) !== line.slice(0, tab)) changed.add(path);
  }
  for (const path of expected.keys()) if (!indexed.has(path)) changed.add(path);
  for (const path of await changedFiles(directory, tree)) changed.add(path);
  if (changed.size > 0) {
    return (
      `The checkout differs from ${where} in ${named([...changed])}: ` +
      'commit and merge the change first.'
    );
  }

  // What the comparisons above leave, such as a file's mode on disk.
  for (const args of [[...DIFF, '--cached'], DIFF]) {
    try {
      await git(directory, args);
    } catch (error) {
      if ((error as { code?: unknown }).code !== 1) throw error;
      return `The checkout has changes that are not on ${where}: commit and merge them first.`;
    }
  }
  return undefined;
}

/**
 * Why the tracked files of the checkout at `directory` are not those of `tree`, or undefined
 * when they are. `where` names the tree in the answer. Untracked files are not looked at.
 */
export async function findDifference(
  directory: string,
  tree: TreeEntry[],
  where: string,
): Promise<string | undefined> {
  try {
    return await compare(directory, tree, where);
  } catch (error) {
    return `git could not compare the checkout with ${where}: ${(error as Error).message}`;
  }
}
