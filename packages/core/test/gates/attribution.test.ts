import { describe, expect, it } from 'vitest';

import { tickersFromEditHistory } from '../../src/index.js';
import { fingerprintOf } from '../../src/render/render.js';
import { signoffFact } from '../../src/gates/model.js';
import { by, clientFor, history, ISSUE, manifest, ticked, unticked } from './helpers.js';
import type { Fixture } from '../helpers/fake-fetch.js';

const ITEM = 'gate:uat:signoff';
const fingerprint = fingerprintOf(signoffFact('uat', manifest));

async function tickerIn(...fixtures: (string | Fixture)[]) {
  const { client } = await clientFor(...fixtures);
  return (await tickersFromEditHistory(client, ISSUE))(ITEM, fingerprint);
}

/** The same section with the box standing for another fact. */
const stale = (body: string) => body.replace(fingerprint, '000000000000');

describe('tickersFromEditHistory', () => {
  it('credits the person who ticked the box', async () => {
    expect(await tickerIn('gates/edits-one-tick')).toBe('blaise');
  });

  it('credits who ticked it last, across pages read once each', async () => {
    const { client, sent } = await clientFor(
      'gates/edits-reticked-page-1',
      'gates/edits-reticked-page-2',
    );
    const tickerOf = await tickersFromEditHistory(client, ISSUE);

    expect(tickerOf(ITEM, fingerprint)).toBe('someone-else');
    expect(tickerOf(ITEM, fingerprint)).toBe('someone-else');
    expect(sent.map(({ variables }) => variables.cursor)).toEqual([null, 'Y3Vyc29yOnBhZ2UtMQ==']);
    expect(sent[0]!.variables).toMatchObject({
      owner: 'mishka-demo',
      name: 'demo-meta',
      number: 42,
    });
  });

  it('keeps the tick with whoever made it when others edit the issue afterwards', async () => {
    const edited = `${ticked}\nAll good.\n`;
    expect(
      await tickerIn(
        history(by('blaise', edited), by('someone-else', ticked), by('release-owner', unticked)),
      ),
    ).toBe('someone-else');
  });

  it('gives nobody for a version without an editor', async () => {
    expect(await tickerIn(history(by(null, ticked), by('blaise', unticked)))).toBeUndefined();
  });

  it('gives nobody when a revision that could hold the tick was deleted', async () => {
    const deleted = { ...by('someone-else', null), deletedAt: '2026-12-10T14:00:00Z' };
    // Skipping it would hand the tick to blaise, who only saved the next version.
    expect(
      await tickerIn(history(by('blaise', ticked), deleted, by('release-owner', unticked))),
    ).toBeUndefined();
    expect(await tickerIn(history(by('blaise', ticked), by('someone-else', null)))).toBeUndefined();
  });

  it('gives nobody when a version in the way has damaged markers', async () => {
    const damaged = ticked.replace('<!-- mishka:end gates:uat -->\n', '');
    expect(
      await tickerIn(
        history(by('blaise', ticked), by('someone-else', damaged), by('release-owner', unticked)),
      ),
    ).toBeUndefined();
  });

  it('gives nobody for a box ticked in the oldest version, or with no history', async () => {
    expect(await tickerIn(history(by('blaise', ticked)))).toBeUndefined();
    expect(await tickerIn(history())).toBeUndefined();
  });

  it('gives nobody for a box that is not ticked now', async () => {
    expect(await tickerIn(history(by('blaise', unticked), by('blaise', ticked)))).toBeUndefined();
    expect(await tickerIn(history(by('blaise', stale(ticked))))).toBeUndefined();
  });

  it('credits who moved a ticked box to another fact', async () => {
    // blaise ticked the old SHAs; someone else rewrote the marker and left the box ticked.
    expect(
      await tickerIn(
        history(
          by('someone-else', ticked),
          by('blaise', stale(ticked)),
          by('release-owner', stale(unticked)),
        ),
      ),
    ).toBe('someone-else');
  });

  it('is not misled by a second line with the same item ID', async () => {
    const line = ticked.split('\n').find((text) => text.startsWith('- [x]'))!;
    // A stale line above the real one must not read as "unticked", which would hand the tick
    // to blaise for removing it.
    const doubled = ticked.replace(line, `${stale(line)}\n${line}`);
    expect(
      await tickerIn(
        history(
          by('blaise', ticked),
          by('someone-else', doubled),
          by('someone-else', ticked),
          by('release-owner', unticked),
        ),
      ),
    ).toBe('someone-else');
  });

  it('counts a box as unticked in a version without the section', async () => {
    expect(await tickerIn(history(by('blaise', ticked), by('release-owner', '## Release')))).toBe(
      'blaise',
    );
  });
});
