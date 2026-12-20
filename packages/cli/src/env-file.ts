import { randomBytes } from 'node:crypto';
import { constants } from 'node:fs';
import { access, chmod, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { gitExec } from '@mishka-release/core';

/**
 * One assignment, with its line ending. A quoted value may run over several lines, so that a
 * hand-written multi-line key is one assignment, and nothing inside a value is read as one.
 */
const ASSIGNMENT =
  /^[ \t\uFEFF]*(?:export[ \t]+)?([\w.-]+)[ \t]*=[ \t]*(?:"(?:\\[\s\S]|[^"\\])*"|'[^']*'|`[^`]*`)?[^\n]*(?:\n|$)/gm;

/** The file's text, or an empty string when there is no file. */
export async function readEnvFile(path: string): Promise<string> {
  try {
    return await readFile(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return '';
    throw error;
  }
}

/** Which of `keys` the text already assigns. */
export function assignedKeys(text: string, keys: string[]): string[] {
  const assigned = new Set([...text.matchAll(ASSIGNMENT)].map((match) => match[1]));
  return keys.filter((key) => assigned.has(key));
}

/** `text` with `entries` in place of any earlier assignment of their keys. */
function withEntries(text: string, entries: Record<string, string>): string {
  const kept = text.replace(ASSIGNMENT, (line, key: string) =>
    Object.hasOwn(entries, key) ? '' : line,
  );
  const lines = Object.entries(entries).map(([key, value]) => `${key}=${value}\n`);
  return `${kept}${kept && !kept.endsWith('\n') ? '\n' : ''}${lines.join('')}`;
}

/** Fails when the file's directory cannot take a new file. */
export async function checkWritable(path: string): Promise<void> {
  await access(dirname(path), constants.W_OK);
}

/**
 * Sets `entries` in the env file and keeps its other lines. The file is replaced in one step
 * by a new one that only its owner can read, so the secrets are never in a file that others
 * can read, even when the old one could be. `values` are written as given.
 */
export async function writeEnvFile(path: string, entries: Record<string, string>): Promise<void> {
  // Through a symlink, so that the link stays and its target is rewritten.
  const target = await realpath(path).catch(() => path);
  const text = withEntries(await readEnvFile(target), entries);
  const temporary = `${target}.${randomBytes(6).toString('hex')}.tmp`;
  try {
    await writeFile(temporary, text, { mode: 0o600, flag: 'wx' });
    // The umask may have taken bits away from the mode above.
    await chmod(temporary, 0o600);
    await rename(temporary, target);
  } finally {
    await rm(temporary, { force: true });
  }
}

/** False unless git says it ignores the file, so also outside a repository. */
export async function isIgnoredByGit(path: string): Promise<boolean> {
  const file = resolve(path);
  try {
    await gitExec(dirname(file), ['check-ignore', '--quiet', '--', file]);
    return true;
  } catch {
    return false;
  }
}
