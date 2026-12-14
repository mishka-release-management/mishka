import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(import.meta.dirname, '..', '..');
const HELPER = join('core', 'src', 'git-exec.ts');
const DIRECT =
  /\b(?:execFile|execFileSync|spawn|spawnSync|exec|execSync)\(\s*['"`]git(?:\.exe)?['"`]/;

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const file = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : sources(file);
    return /\.[cm]?ts$/.test(entry.name) ? [file] : [];
  });
}

describe('Executables come from PATH only', () => {
  it('runs git only through gitExec', () => {
    const packages = readdirSync(ROOT).map((name) => join(ROOT, name, 'src'));
    const offenders = packages
      .flatMap((dir) => {
        try {
          return sources(dir);
        } catch {
          return [];
        }
      })
      .filter((file) => relative(ROOT, file) !== HELPER)
      .filter((file) => DIRECT.test(readFileSync(file, 'utf8')))
      .map((file) => relative(ROOT, file));

    expect(offenders).toEqual([]);
  });
});
