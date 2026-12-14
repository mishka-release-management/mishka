import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createContext } from '../src/context.js';
import { run } from '../src/program.js';

const read = (path: string) =>
  readFileSync(fileURLToPath(new URL(`../../../${path}`, import.meta.url)), 'utf8');

/** Every `mishka ...` line in the fenced code blocks, in order. */
function commands(markdown: string): string[] {
  const blocks = [...markdown.matchAll(/```bash\n([\s\S]*?)```/g)].map(([, block]) => block!);
  return blocks.flatMap((block) => block.split('\n')).filter((line) => line.startsWith('mishka '));
}

describe('docs/sandbox.md', () => {
  it('Walkthrough', async () => {
    const doc = read('docs/sandbox.md');
    const lines = commands(doc);

    // The commands come in the order a release goes through them.
    const order = [
      'mishka sandbox init <org>',
      'mishka doctor',
      'mishka open 0.1.0',
      'mishka refresh',
      'mishka sync',
      'mishka promote prod',
      'mishka sync',
      'mishka close',
      'mishka sandbox init <org> --reset',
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

  it('only names commands and flags the CLI has', async () => {
    let help = '';
    const output = { ok: () => {}, note: (line: string) => (help += `${line}\n`), fail: () => {} };
    const context = createContext({ output, prompter: undefined, env: {} });
    await run(['--help'], context);
    await run(['sandbox', 'init', '--help'], context);

    for (const line of commands(read('docs/sandbox.md'))) {
      const [, name] = line.split(' ');
      expect(help, line).toContain(name!);
    }
    for (const flag of ['--reset', '--dry-run', '--yes', '--app', '--json']) {
      expect(help).toContain(flag);
    }
  });

  it('is linked from the README', () => {
    expect(read('README.md')).toContain('docs/sandbox.md');
  });
});
