import { describe, expect, it } from 'vitest';
import {
  BUILTIN_PRECHECKS,
  createGitHubClient,
  renderSections,
  runBuiltinPrechecks,
  toPrechecksView,
  type ResolvedRepo,
} from '../../src/index.js';
import { fakeFetch, loadFixture, type Fixture } from '../helpers/fake-fetch.js';

const SHA = 'ba402f8b3a29d994f3f77b25a3495afcfcd56a8a';
const MERGE_BASE = '1405df66cbe219b0bf6355bc3d60361a8376b6b4';
const AT = '2026-12-13T10:00:00Z';
const BASE = 'env/example-merge-base';
const CHECKS = BUILTIN_PRECHECKS.filter(({ check }) => check === 'env');

const repo = (name: string, envSchema?: string): ResolvedRepo => ({
  name,
  repo: `mishka-demo/${name}`,
  source: 'develop',
  target: 'main',
  ...(envSchema !== undefined && { hooks: { env_schema: envSchema } }),
});

/** The comparison of a release that changed these files. */
function compare(...files: object[]): Fixture {
  const fixture = loadFixture('compare/demo-api-ahead');
  return { ...fixture, body: { ...(fixture.body as object), files } };
}

const changed = (status = 'modified', filename = '.env.example') => ({ filename, status });

/** A contents answer for a file with this text. */
function file(text: string): Fixture {
  const fixture = loadFixture(BASE);
  const content = Buffer.from(text).toString('base64');
  return { ...fixture, body: { ...(fixture.body as object), content } };
}

async function run(target: ResolvedRepo, ...fixtures: (string | Fixture)[]) {
  const fake = fakeFetch(...fixtures);
  const client = await createGitHubClient({
    auth: { token: async () => 'ghs_REDACTED' },
    fetch: fake.fetch,
  });
  const results = await runBuiltinPrechecks(client, target, SHA, CHECKS, { at: AT });
  const rendered = renderSections('prechecks', toPrechecksView([results]))[0]!.content;
  return { ...results, rendered, calls: fake.requests.map(({ url }) => url) };
}

const web = repo('demo-web', '.env.example');
const contentsUrl = (ref: string) =>
  `https://api.github.com/repos/mishka-demo/demo-web/contents/.env.example?ref=${ref}`;
const unchanged = {
  check: 'env',
  label: 'Env keys',
  status: 'pass',
  summary: 'No env key changes',
};

describe('env keys', () => {
  it('Key added', async () => {
    const { items, rendered, calls } = await run(
      web,
      compare(changed()),
      BASE,
      'env/example-added',
    );

    expect(items).toEqual([
      {
        check: 'env',
        label: 'New env keys configured',
        status: 'manual',
        summary: 'Added: `PAYMENTS_URL`.',
        fact: '+PAYMENTS_URL',
      },
    ]);
    expect(rendered).toMatch(
      /- \[ \] <!-- mishka:item precheck:demo-web:env \w+ --> New env keys configured: Added: `PAYMENTS_URL`\./,
    );
    expect(calls.slice(1)).toEqual([contentsUrl(MERGE_BASE), contentsUrl(SHA)]);
  });

  it('Key removed', async () => {
    const { items } = await run(web, compare(changed()), BASE, 'env/example-removed');

    expect(items[0]).toMatchObject({
      label: 'New env keys configured',
      summary: 'Removed: `LEGACY_FLAG`.',
      fact: '-LEGACY_FLAG',
    });
  });

  it('Env schema not configured', async () => {
    const { items, rendered, calls } = await run(repo('demo-api'), compare(changed()));

    expect(items).toEqual([
      {
        check: 'env',
        label: 'Check for new env keys',
        status: 'manual',
        summary: 'No env schema file is configured in .mishka.yml',
        fact: 'unconfigured',
      },
    ]);
    expect(rendered).toContain('### demo-api\n\n- [ ] <!-- mishka:item precheck:demo-api:env ');
    expect(calls).toHaveLength(1);
  });

  it('sorts the keys, added before removed', async () => {
    const { items } = await run(
      web,
      compare(changed()),
      file('OLD_B=1\nOLD_A=1\n'),
      file('NEW_B=1\nNEW_A=1\n'),
    );

    expect(items[0]).toMatchObject({
      summary: 'Added: `NEW_A`, `NEW_B`. Removed: `OLD_A`, `OLD_B`.',
      fact: '+NEW_A +NEW_B -OLD_A -OLD_B',
    });
  });

  it('passes an unchanged file that exists at the release SHA', async () => {
    const { items, calls } = await run(web, compare(changed('modified', 'src/index.ts')), BASE);

    expect(items).toEqual([unchanged]);
    expect(calls.slice(1)).toEqual([contentsUrl(SHA)]);
  });

  it('Env schema file not found', async () => {
    const { items, rendered, calls } = await run(
      web,
      compare(changed('modified', 'src/index.ts')),
      'contents-not-found',
    );

    const summary = 'Env schema file `.env.example` not found at ba402f8';
    expect(items).toEqual([{ check: 'env', label: 'Env keys', status: 'warn', summary }]);
    expect(rendered).toContain(`- **Warning:** Env keys: ${summary}`);
    expect(calls.slice(1)).toEqual([contentsUrl(SHA)]);
  });

  it('keeps a configured path from breaking the markdown', async () => {
    const path = 'a`b <!-- mishka:end --> @ops|&\n# c';

    const { items } = await run(repo('demo-web', path), compare(), 'contents-not-found');

    expect(items[0]!.summary).toBe(
      'Env schema file `a%60b %3C!-- mishka:end --%3E %40ops%7C%26%0A# c` not found at ba402f8',
    );
  });

  it('passes when only values and comments changed', async () => {
    const { items } = await run(
      web,
      compare(changed()),
      file('# before\nA=fake-one\nB=\n'),
      file('# after\n\n  export A = fake-two\nB=fake-three\n# C=commented-out\n'),
    );

    expect(items).toEqual([unchanged]);
  });

  it('lists every key of an added file', async () => {
    const { items } = await run(
      web,
      compare(changed('added')),
      'contents-not-found',
      file('B=1\r\nA.url=2\r\n'),
    );

    expect(items[0]).toMatchObject({ summary: 'Added: `A.url`, `B`.' });
  });

  it('lists every key as removed when the file is renamed away', async () => {
    const renamed = { ...changed('renamed', 'env.sample'), previous_filename: '.env.example' };

    const { items } = await run(web, compare(renamed), file('A=1\n'), 'contents-not-found');

    expect(items[0]).toMatchObject({ summary: 'Removed: `A`.' });
  });

  it('finds a schema path written with a leading "./"', async () => {
    const { items, calls } = await run(
      repo('demo-web', './.env.example'),
      compare(changed()),
      BASE,
      'env/example-added',
    );

    expect(items[0]!.summary).toBe('Added: `PAYMENTS_URL`.');
    expect(calls[1]).toBe(contentsUrl(MERGE_BASE));
  });

  it('never takes a line of a multi-line value for a key, or publishes a value', async () => {
    const head = [
      'QUOTED="FakeQuotedLine',
      'FakeQuotedPadding==',
      'FakeEscaped\\" still inside',
      'FakeInside=fake-inner-value"',
      "SINGLE='FakeSingleLine",
      "FakeSinglePadding='",
      'BACKTICK=`FakeBacktickLine',
      'FakeBacktickPadding=`',
      'PEM=-----BEGIN FAKE KEY-----',
      'FakePemPadding=',
      '-----END FAKE KEY-----',
      'PLAIN=FakePlainValue=with=equals',
      'CLOSED="FakeClosed" # FakeComment=1',
      'LAST=it\'s "FakeUnquoted',
    ].join('\n');

    const results = await run(web, compare(changed()), file(''), file(head));

    expect(results.items[0]!.summary).toBe(
      'Added: `BACKTICK`, `CLOSED`, `LAST`, `PEM`, `PLAIN`, `QUOTED`, `SINGLE`.',
    );
    expect(JSON.stringify(results)).not.toMatch(/Fake|fake-inner/);
  });

  it('publishes no value of the schema file', async () => {
    const results = await run(web, compare(changed()), BASE, 'env/example-added');

    expect(JSON.stringify(results)).not.toMatch(/fake-|postgres/);
  });

  it.each(['A="FakeNeverClosed\nFakePadding=', 'A=-----BEGIN FAKE KEY-----\nFakePadding='])(
    'fails without quoting the file when a value never ends',
    async (text) => {
      const results = await run(web, compare(changed()), file(''), file(text));

      expect(results.items).toEqual([
        {
          check: 'env',
          label: 'env',
          status: 'fail',
          summary:
            `Could not run: Line 1 of .env.example at ${SHA} starts a value that never ends, ` +
            'so its keys cannot be read',
        },
      ]);
      expect(JSON.stringify(results)).not.toContain('Fake');
    },
  );
});
