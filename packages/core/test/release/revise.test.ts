import { describe, expect, it } from 'vitest';
import {
  createGitHubClient,
  ManifestCorruptError,
  parseManifest,
  readSection,
  ReleaseUsageError,
  reviseManifest,
  UnpostedEventsError,
} from '../../src/index.js';
import { META, SHAS } from '../helpers/fake-github.js';
import { CENTRAL, NOW, openedRelease, type Opened } from '../helpers/releases.js';

const [API, WORKER] = [SHAS['api']!, SHAS['worker']!];
const FIX = '1'.repeat(40);
const LATER = '2'.repeat(40);

const revise = async ({ client, config, release }: Opened) =>
  reviseManifest(client, config, await release(), { at: NOW, actor: 'octocat' });

const written = ({ parent }: Opened) => parseManifest(parent.body, { repo: META, number: 1 })!;

/** The `manifest.revised` events after the one that opening posted. */
const revisions = (opened: Opened) => opened.eventsOfType('manifest.revised').slice(1);

/**
 * A client whose first request matching `when` is held until `first` has run, as when another
 * process gets there first.
 */
async function interrupted(opened: Opened, when: RegExp, first: () => Promise<unknown>) {
  let pending = true;
  return createGitHubClient({
    auth: { token: async () => 'ghs_REDACTED' },
    fetch: async (input, init) => {
      if (pending && (init?.method ?? 'GET') === 'GET' && when.test(String(input))) {
        pending = false;
        await first();
      }
      return opened.github.fetch(input, init);
    },
    throttle: false,
  });
}

describe('reviseManifest', () => {
  it('A fix lands on one repo', async () => {
    const opened = await openedRelease();
    const before = opened.parent.body;
    opened.github.heads['api'] = FIX;

    const result = await revise(opened);

    expect(result.moved).toEqual(['api']);
    expect(result.manifest).toEqual(written(opened));
    expect(written(opened)).toMatchObject({
      rev: 2,
      env: 'uat',
      repos: { api: { sha: FIX, status: 'changed' }, worker: { sha: WORKER } },
    });
    expect(revisions(opened)).toEqual([
      {
        v: 1,
        type: 'manifest.revised',
        rev: 2,
        repos: [
          {
            repo: 'api',
            old_sha: API,
            new_sha: FIX,
            compare_url: `https://github.com/acme/api/compare/${API}...${FIX}`,
          },
        ],
        at: NOW,
        actor: 'octocat',
      },
    ]);
    const table = readSection(opened.parent.body, 'release:repos');
    expect(table).toContain(
      `| api (acme/api) | \`${FIX.slice(0, 7)}\` | changed | [compare](https://github.com/acme/api/compare/main...${FIX}) |`,
    );
    expect(table).toContain(`| worker (acme/worker) | \`${WORKER.slice(0, 7)}\` |`);
    for (const id of ['release:summary', 'gates:uat']) {
      expect(readSection(opened.parent.body, id)).toBe(readSection(before, id));
    }
  });

  it('Nothing moved', async () => {
    const opened = await openedRelease();

    const result = await revise(opened);

    expect(result).toMatchObject({ moved: [], manifest: { rev: 1 } });
    expect(written(opened).rev).toBe(1);
    expect(revisions(opened)).toEqual([]);
    expect(opened.github.writes).toEqual([]);
  });

  it('Unchanged repo gets a fix', async () => {
    const opened = await openedRelease(CENTRAL, { unchanged: ['worker'] });
    expect(written(opened).repos['worker']).toEqual({ sha: WORKER, status: 'unchanged' });
    opened.github.heads['worker'] = FIX;

    await revise(opened);

    expect(written(opened).repos['worker']).toEqual({ sha: FIX, status: 'changed' });
    expect(readSection(opened.parent.body, 'release:repos')).toContain(
      `[compare](https://github.com/acme/worker/compare/main...${FIX})`,
    );
  });

  it('writes nothing more when run again', async () => {
    const opened = await openedRelease();
    opened.github.heads['api'] = FIX;
    await revise(opened);
    opened.github.writes.length = 0;

    await expect(revise(opened)).resolves.toMatchObject({ moved: [], manifest: { rev: 2 } });
    expect(opened.github.writes).toEqual([]);
  });

  it('records a move once when another refresh wrote first', async () => {
    const opened = await openedRelease();
    opened.github.heads['api'] = FIX;
    const release = await opened.release();
    // The other refresh writes while this one is reading the branches.
    const client = await interrupted(opened, /\/branches\//, () => revise(opened));

    const result = await reviseManifest(client, opened.config, release, { at: NOW });

    expect(result).toMatchObject({ moved: [], manifest: { rev: 2 } });
    expect(written(opened).rev).toBe(2);
    expect(revisions(opened)).toHaveLength(1);
  });

  it('numbers its revision after the one another refresh wrote first', async () => {
    const opened = await openedRelease();
    opened.github.heads['api'] = FIX;
    const release = await opened.release();
    const client = await interrupted(opened, /\/branches\//, async () => {
      await revise(opened);
      opened.github.heads['api'] = LATER;
    });

    const result = await reviseManifest(client, opened.config, release, { at: NOW });

    expect(result).toMatchObject({ moved: ['api'], manifest: { rev: 3 } });
    expect(revisions(opened)).toMatchObject([
      { rev: 2, repos: [{ old_sha: API, new_sha: FIX }] },
      { rev: 3, repos: [{ old_sha: FIX, new_sha: LATER }] },
    ]);
  });

  it('never puts back a head that another refresh has moved on from', async () => {
    const opened = await openedRelease();
    opened.github.heads['api'] = FIX;
    const release = await opened.release();
    // Before this refresh reads the issue, a later commit lands and is recorded.
    const client = await interrupted(opened, /\/issues\/1$/, async () => {
      opened.github.heads['api'] = LATER;
      await revise(opened);
    });

    const result = await reviseManifest(client, opened.config, release, { at: NOW });

    expect(result.moved).toEqual([]);
    expect(written(opened).repos['api']!.sha).toBe(LATER);
    expect(revisions(opened)).toHaveLength(1);
  });

  it('keeps an edit a person made while it was reading', async () => {
    const opened = await openedRelease();
    opened.github.heads['api'] = FIX;
    const release = await opened.release();
    const client = await interrupted(opened, /\/branches\//, async () =>
      opened.github.edit(1, 'ada', (body) => `${body}\nA note.\n`),
    );

    await reviseManifest(client, opened.config, release, { at: NOW });

    expect(opened.parent.body).toContain('A note.');
    expect(written(opened).rev).toBe(2);
    expect(revisions(opened)).toHaveLength(1);
  });

  it('reports the event it could not post', async () => {
    const opened = await openedRelease();
    opened.github.heads['api'] = FIX;
    opened.github.failures.when = (_method, path) => path.endsWith('/comments');

    await expect(revise(opened)).rejects.toThrow(UnpostedEventsError);
    expect(written(opened).rev).toBe(2);
  });

  it.each([
    [
      'refuses a repo that mishka.yml no longer lists',
      (opened: Opened) => void opened.config.repos.pop(),
      ReleaseUsageError,
    ],
    [
      'refuses a repo that the manifest does not have',
      (opened: Opened) =>
        void opened.config.repos.push({ ...opened.config.repos[0]!, name: 'web' }),
      ReleaseUsageError,
    ],
  ])('%s', async (_name, change, error) => {
    const opened = await openedRelease();
    opened.github.heads['api'] = FIX;
    change(opened);

    await expect(revise(opened)).rejects.toThrow(error);
    expect(opened.github.writes).toEqual([]);
  });

  it('refuses an issue that lost its manifest', async () => {
    const opened = await openedRelease();
    const release = await opened.release();
    opened.github.edit(1, 'ada', (body) => body.replace(/<!-- mishka:manifest .*-->/, ''));

    await expect(
      reviseManifest(opened.client, opened.config, release, { at: NOW }),
    ).rejects.toThrow(ManifestCorruptError);
    expect(opened.github.writes).toEqual([]);
  });
});
