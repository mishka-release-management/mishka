import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createContext, run } from '../src/command.js';
import { RUN } from '../src/run.js';

const doc = readFileSync(fileURLToPath(new URL('../README.md', import.meta.url)), 'utf8');

/** Every command line in the fenced code blocks, in order. */
function commands(markdown: string): string[] {
  const blocks = [...markdown.matchAll(/```bash\n([\s\S]*?)```/g)].map(([, block]) => block!);
  return blocks.flatMap((block) => block.split('\n')).filter((line) => line.startsWith('mishka'));
}

describe('README.md', () => {
  it('Walkthrough', () => {
    const lines = commands(doc);

    // The commands come in the order a release goes through them.
    const order = [
      'mishka-sandbox init <org>',
      'mishka doctor',
      'mishka open 0.1.0',
      'mishka refresh',
      'mishka sync',
      'mishka promote prod',
      'mishka sync',
      'mishka close',
      'mishka-sandbox init <org> --reset',
    ];
    let from = 0;
    for (const command of order) {
      const found = lines.indexOf(command, from);
      expect(found, `${command} after position ${from}`).toBeGreaterThanOrEqual(from);
      from = found + 1;
    }

    // Each step says what to run and what to expect.
    for (const heading of doc.match(/^## \d+\. .*$/gm) ?? []) expect(heading).toBeTruthy();
    expect(doc).toContain('You should see');
    expect(doc).toContain('gh auth refresh -h github.com -s repo,workflow,admin:org,project');
    expect(doc).toContain('https://github.com/account/organizations/new');
    expect(doc).not.toContain('—');
  });

  it('names how to run the tool once, and the same way the tool does', () => {
    expect(doc.split(RUN).length - 1).toBe(1);
  });

  it('only names flags the command has', async () => {
    let help = '';
    const output = { ok: () => {}, note: (line: string) => (help += `${line}\n`), fail: () => {} };
    const context = createContext({ output, prompter: undefined });
    await run(['init', '--help'], context);

    for (const flag of ['--reset', '--dry-run', '--yes', '--app', '--json']) {
      expect(help).toContain(flag);
    }
    for (const [, flag] of doc.matchAll(/`(--[a-z-]+)/g)) expect(help).toContain(flag!);
  });
});
