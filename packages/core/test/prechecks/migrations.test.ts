import { describe, expect, it } from 'vitest';
import {
  BUILTIN_PRECHECKS,
  createGitHubClient,
  eventText,
  readItems,
  renderEventComment,
  renderSections,
  runBuiltinPrechecks,
  toPrechecksView,
  type ResolvedRepo,
} from '../../src/index.js';
import { fakeFetch, loadFixture } from '../helpers/fake-fetch.js';

const SHA = 'ba402f8b3a29d994f3f77b25a3495afcfcd56a8a';
const AT = '2026-12-13T10:00:00Z';

interface File {
  filename: string;
  status: string;
  previous_filename?: string;
}

const file = (filename: string, status = 'added'): File => ({ filename, status });

const repo = (name: string, migrations?: string[]): ResolvedRepo => ({
  name,
  repo: `mishka-demo/${name}`,
  source: 'develop',
  target: 'main',
  ...(migrations !== undefined && { hooks: { migrations } }),
});

const api = repo('demo-api', ['db/migrations/**']);

/** Only this check, so that the others do not change what these tests see. */
const checks = BUILTIN_PRECHECKS.filter(({ check }) => check === 'migrations');

/** Runs the check on the recorded comparison, with these changed files. */
async function run(files: File[], resolved: ResolvedRepo = api) {
  const fixture = loadFixture('compare/demo-api-ahead');
  const fake = fakeFetch({ ...fixture, body: { ...(fixture.body as object), files } });
  const client = await createGitHubClient({
    auth: { token: async () => 'ghs_REDACTED' },
    fetch: fake.fetch,
  });
  const results = await runBuiltinPrechecks(client, resolved, SHA, checks, { at: AT });
  const item = results.items.find(({ check }) => check === 'migrations')!;
  const content = renderSections('prechecks', toPrechecksView([results]))[0]!.content;
  return { results, item, content };
}

describe('migrations precheck', () => {
  it('Migration added', async () => {
    const { results, item, content } = await run([
      file('src/payments.ts', 'modified'),
      file('db/migrations/0042_add_index.sql'),
    ]);

    const summary = '1 file: `db/migrations/0042_add_index.sql`';
    expect(item).toEqual({
      check: 'migrations',
      label: 'Migrations reviewed',
      status: 'manual',
      summary,
      fact: '["added:db/migrations/0042_add_index.sql"]',
    });
    expect(content).toContain(`--> Migrations reviewed: ${summary}\n`);
    expect(readItems(content).get('precheck:demo-api:migrations')!.checked).toBe(false);
    expect(results.events).toContainEqual({
      v: 1,
      type: 'precheck.result',
      repo: 'demo-api',
      check: 'migrations',
      status: 'manual',
      summary,
      at: AT,
    });
  });

  it('Hook not configured', async () => {
    const { item, content } = await run([file('db/migrations/0001_init.sql')], repo('demo-web'));

    expect(item).toEqual({
      check: 'migrations',
      label: 'Check for migrations',
      status: 'manual',
      summary: 'No migrations path is configured in .mishka.yml',
      fact: 'unconfigured',
    });
    expect(readItems(content).get('precheck:demo-web:migrations')!.checked).toBe(false);
  });

  it('treats an empty list of migrations paths as not configured', async () => {
    const { item } = await run([file('db/migrations/0001.sql')], repo('demo-web', []));

    expect(item.label).toBe('Check for migrations');
  });

  it('No migration changes', async () => {
    const { item } = await run([file('src/payments.ts', 'modified'), file('db/seed.sql')]);

    expect(item).toEqual({
      check: 'migrations',
      label: 'Migrations',
      status: 'pass',
      summary: 'No migration changes',
    });
  });

  it('Glob written with a leading ./ or a trailing slash', async () => {
    const files = [file('db/migrations/0001.sql'), file('schema/a/b.sql'), file('seed/c.sql')];

    const { item } = await run(files, repo('demo-api', ['./db/migrations/**', './schema/']));

    expect(item.status).toBe('manual');
    expect(item.summary).toBe('2 files: `db/migrations/0001.sql`, `schema/a/b.sql`');
  });

  it('Glob written with a leading slash', async () => {
    const globs = ['db/migrations/**', '/schema/**'];

    const { item, content } = await run([file('db/migrations/0001.sql')], repo('demo-api', globs));

    const summary =
      'Globs in hooks.migrations are relative to the repo root; ' +
      'remove the leading / from `/schema/**`';
    expect(item).toEqual({ check: 'migrations', label: 'Migrations', status: 'fail', summary });
    expect(content).toContain(`- **Fail:** Migrations: ${summary}\n`);
  });

  it('counts removed and renamed files, whichever side of the rename matches', async () => {
    const { item } = await run([
      {
        filename: 'db/migrations/0003_new.sql',
        status: 'renamed',
        previous_filename: 'db/migrations/0003_old.sql',
      },
      file('db/migrations/0001_init.sql', 'removed'),
      {
        filename: 'archive/0002.sql',
        status: 'renamed',
        previous_filename: 'db/migrations/0002.sql',
      },
    ]);

    expect(item.summary).toBe(
      '3 files: `archive/0002.sql` (renamed from `db/migrations/0002.sql`), ' +
        '`db/migrations/0001_init.sql` (removed), ' +
        '`db/migrations/0003_new.sql` (renamed from `db/migrations/0003_old.sql`)',
    );
    expect(item.fact).toBe(
      JSON.stringify([
        'removed:db/migrations/0001_init.sql',
        'renamed:archive/0002.sql',
        'renamed:db/migrations/0003_new.sql',
      ]),
    );
  });

  it('matches any of several globs, with * within one directory and ** across them', async () => {
    const { item } = await run(
      [
        file('api/db/a.sql'),
        file('api/db/nested/b.sql'),
        file('schema/deep/er/c.sql'),
        file('docs/d.sql'),
      ],
      repo('demo-api', ['api/db/*', 'schema/**']),
    );

    expect(item.summary).toBe('2 files: `api/db/a.sql`, `schema/deep/er/c.sql`');
  });

  it('lists at most 20 files, and every match is part of the fact', async () => {
    const files = Array.from({ length: 23 }, (_, index) =>
      file(`db/migrations/${String(index).padStart(2, '0')}.sql`),
    );

    const { item } = await run([...files].reverse());

    expect(item.summary).toMatch(/^23 files: `db\/migrations\/00\.sql`, /);
    expect(item.summary).toMatch(/`db\/migrations\/19\.sql` and 3 more$/);
    expect(item.summary).not.toContain('20.sql');
    expect(JSON.parse(item.fact!)).toHaveLength(23);
    const changed = await run([...files.slice(0, 22), file('db/migrations/22.sql', 'removed')]);
    expect(changed.item.summary).toBe(item.summary);
    expect(changed.item.fact).not.toBe(item.fact);
  });

  it('keeps a hostile path from breaking the line or forging a marker', async () => {
    const path = 'db/migrations/`<!-- mishka:end precheck:demo-api -->\n- [x] @ops &amp; |‮.sql';

    const { results, item, content } = await run([file(path)]);

    expect(item.summary).toBe(
      '1 file: `db/migrations/%60%3C!-- mishka:end precheck:demo-api --%3E%0A- [x] ' +
        '%40ops %26amp; %7C%E2%80%AE.sql`',
    );
    expect(content).toContain(`: ${item.summary}\n`);
    expect([...readItems(content).keys()]).toEqual(['precheck:demo-api:migrations']);
    const event = results.events.find(
      (other) => other.type === 'precheck.result' && other.check === 'migrations',
    )!;
    expect(renderEventComment(event).split('\n')).toHaveLength(2);
    expect(renderEventComment(event).match(/<!--/g)).toHaveLength(1);
    expect(eventText(event)).toContain('%40ops');
    expect(renderEventComment(event)).not.toContain('&#8205;');
  });
});
