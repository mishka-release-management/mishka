import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const directory = new URL('../.github/workflows/', import.meta.url);

describe('Actions are pinned', () => {
  it.each(readdirSync(directory))(
    '%s pins every action to a commit SHA with a version comment',
    (file) => {
      const uses = readFileSync(new URL(file, directory), 'utf8')
        .split('\n')
        .filter((line) => /^\s*(- )?(&\S+\s+)?uses:/.test(line))
        .filter((line) => !/uses:\s*\.\//.test(line));
      for (const line of uses) {
        expect(line).toMatch(/uses:\s*[\w.-]+(\/[\w.-]+)+@[0-9a-f]{40} # v\d+\.\d+\.\d+$/);
      }
    },
  );
});
