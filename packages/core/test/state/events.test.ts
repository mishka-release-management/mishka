import { readFileSync } from 'node:fs';
import { Ajv2020 } from 'ajv/dist/2020.js';
import { describe, expect, it } from 'vitest';
import {
  AuditEventCorruptError,
  createGitHubClient,
  eventText,
  normalizeLogin,
  parseCentralConfig,
  parseEventComment,
  readEvents,
  readIssueEvents,
  renderEventComment,
  trustFrom,
  type AuditEvent,
  type IssueComment,
} from '../../src/index.js';
import { fakeFetch, loadFixture } from '../helpers/fake-fetch.js';

const REPO = 'mishka-demo/demo-meta';
const at = '2026-12-10T14:02:00Z';
const SHA = 'def4567890abcdef1234567890abcdef12345678';
const OLD_SHA = 'abc1234567890abcdef1234567890abcdef12345';
const RUN_URL = 'https://github.com/acme/api/actions/runs/123456';
const COMPARE_URL = 'https://github.com/acme/api/compare/abc1234...def4567';

/** One valid event of each type, with the prose it renders to. */
const EXAMPLES: [AuditEvent, string][] = [
  [
    {
      v: 1,
      type: 'release.opened',
      version: '1.4.0',
      release_id: 'rel/1.4.0',
      environments: ['uat', 'prod'],
      repos: ['api', 'web', 'worker'],
      at,
      actor: 'alice',
    },
    'Release **1.4.0** opened for api, web and worker, going through uat and prod.',
  ],
  [
    {
      v: 1,
      type: 'manifest.revised',
      rev: 2,
      repos: [
        { repo: 'api', old_sha: OLD_SHA, new_sha: SHA, compare_url: COMPARE_URL },
        { repo: 'web', old_sha: null, new_sha: SHA },
      ],
      at,
    },
    `Manifest revision 2: **api** \`abc1234\` → \`def4567\` ([compare](${COMPARE_URL})) and **web** at \`def4567\`.`,
  ],
  [
    {
      v: 1,
      type: 'precheck.result',
      repo: 'api',
      check: 'migrations',
      status: 'fail',
      summary: '2 migrations are not applied',
      at,
    },
    'Precheck **migrations** for **api** failed: 2 migrations are not applied.',
  ],
  [
    {
      v: 1,
      type: 'deploy.run',
      repo: 'api',
      environment: 'uat',
      run_id: 123456,
      run_url: RUN_URL,
      sha: SHA,
      conclusion: 'success',
      at,
    },
    `**api** deployed \`def4567\` to uat: [run 123456](${RUN_URL}) succeeded.`,
  ],
  [
    {
      v: 1,
      type: 'deploy.mismatch',
      repo: 'api',
      environment: 'uat',
      deployed_sha: OLD_SHA,
      manifest_sha: SHA,
      at,
    },
    '**api** has `abc1234` deployed in uat, but the manifest has `def4567`.',
  ],
  [
    { v: 1, type: 'gate.passed', gate: 'cr-approved', environment: 'uat', at },
    'Gate **cr-approved** passed in uat.',
  ],
  [
    {
      v: 1,
      type: 'gate.waived',
      gate: 'cr-approved',
      environment: 'prod',
      reason: 'hotfix approved by phone.',
      at,
      actor: 'alice',
    },
    '@alice waived gate **cr-approved** in prod: hotfix approved by phone.',
  ],
  [
    { v: 1, type: 'signoff.ignored', gate: 'signoff', environment: 'uat', by: 'someone-else', at },
    '@&#8205;someone-else ticked the **signoff** box for uat, but is not an approver; the gate stays open.',
  ],
  [
    { v: 1, type: 'tag.created', repo: 'api', tag: 'rel/1.4.0', sha: SHA, at },
    'Tagged **api** `def4567` as `rel/1.4.0`.',
  ],
  [
    {
      v: 1,
      type: 'release.closed',
      version: '1.4.0',
      tags: [
        { repo: 'api', tag: 'rel/1.4.0', sha: SHA },
        { repo: 'web', tag: 'rel/1.4.0', sha: OLD_SHA },
      ],
      at,
      actor: 'alice',
    },
    'Release **1.4.0** closed. Tagged **api** `def4567` as `rel/1.4.0` and **web** `abc1234` as `rel/1.4.0`.',
  ],
  [
    {
      v: 1,
      type: 'release.cancelled',
      version: '1.4.0',
      reason: 'Blocking bug in payments',
      at,
      actor: 'alice',
    },
    'Release **1.4.0** cancelled: Blocking bug in payments.',
  ],
  [
    { v: 1, type: 'backmerge.required', repo: 'api', commits: [SHA, OLD_SHA, SHA], at },
    '**api** needs a backmerge: 3 commits are missing from the source branch.',
  ],
  [
    {
      v: 1,
      type: 'checklist.changed',
      section: 'precheck:api',
      reset: [{ item: 'precheck:api:migrations', text: 'Migrations reviewed (1 file)' }],
      removed: [{ item: 'precheck:api:pr-14', text: '#14 Add payment retries' }],
      at,
    },
    'In **precheck:api**, 1 ticked item was reset because what it checks changed: Migrations reviewed (1 file). 1 ticked item was removed: #14 Add payment retries.',
  ],
];

const example = <Type extends AuditEvent['type']>(type: Type) =>
  EXAMPLES.find(([event]) => event.type === type) as [Extract<AuditEvent, { type: Type }>, string];

const comment = (body: string, id = 501): IssueComment => ({
  id,
  author: 'octocat',
  body,
  createdAt: at,
  updatedAt: at,
  url: `https://github.com/${REPO}/issues/42#issuecomment-${id}`,
});

const read = (body: string) => parseEventComment(comment(body));

/** Reads an issue whose comments have these bodies, through the adapter. */
async function readFromIssue(bodies: string[]) {
  const recorded = loadFixture('issues/comments-list');
  const [first] = recorded.body as object[];
  const fake = fakeFetch({
    ...recorded,
    body: bodies.map((body, index) => ({
      ...first,
      id: 501 + index,
      body,
      html_url: comment('', 501 + index).url,
    })),
  });
  const client = await createGitHubClient({
    auth: { token: async () => 'ghs_REDACTED' },
    fetch: fake.fetch,
  });
  const trust = { owners: ['octocat'] };
  const { events } = await readIssueEvents(client, { repo: REPO, number: 42 }, trust);
  return events.map(({ event }) => event);
}

describe('Audit events', () => {
  it.each(EXAMPLES.map(([event, visible]) => [event.type, event, visible] as const))(
    'Render each event type: %s',
    (_, event, visible) => {
      const lines = renderEventComment(event).split('\n');

      expect(lines).toHaveLength(2);
      expect(lines[0]).toBe(`<!-- mishka:event ${JSON.stringify(event)} -->`);
      expect(read(lines.join('\n'))).toEqual(event);
      expect(lines[1]).toBe(visible);
      // A sentence ends at punctuation followed by a space or the end of the text.
      expect(visible.match(/[.!?](\s|$)/g)?.length).toBeOneOf([1, 2]);
    },
  );

  it('Render a checklist.changed event', () => {
    const [event, visible] = example('checklist.changed');

    const [header, prose] = renderEventComment(event).split('\n');

    expect(header).toBe(`<!-- mishka:event ${JSON.stringify(event)} -->`);
    expect(prose).toBe(visible);
  });

  it('words a checklist change with several items, or only removals', () => {
    const [event] = example('checklist.changed');
    const items = [
      { item: 'a', text: 'One' },
      { item: 'b', text: 'Two' },
    ];

    expect(renderEventComment({ ...event, reset: items, removed: [] })).toContain(
      '\nIn **precheck:api**, 2 ticked items were reset because what they check changed: One; Two.',
    );
    expect(renderEventComment({ ...event, reset: [], removed: items })).toContain(
      '\nIn **precheck:api**, 2 ticked items were removed: One; Two.',
    );
  });

  it('Render a signoff.ignored event', () => {
    const [event, text] = example('signoff.ignored');

    const body = renderEventComment(event);

    expect(body).toBe(`<!-- mishka:event ${JSON.stringify(event)} -->\n${text}`);
    expect(body).toContain(
      'someone-else ticked the **signoff** box for uat, but is not an approver',
    );
    expect(body).not.toContain('@someone-else');
    expect(read(body)).toEqual(event);
  });

  it('refuses a checklist change that names no item, as the published schema does', () => {
    const [event] = example('checklist.changed');
    const empty = { ...event, reset: [], removed: [] };
    const file = new URL('../../../../schemas/audit-event.schema.json', import.meta.url);
    const validate = new Ajv2020({ validateFormats: false }).compile(
      JSON.parse(readFileSync(file, 'utf8')),
    );

    expect(() => renderEventComment(empty)).toThrow('Must name an item');
    expect(validate(empty)).toBe(false);
  });

  it('Parse events back', async () => {
    const events = EXAMPLES.slice(0, 5).map(([event]) => event);
    const [one, two, three, four, five] = events.map(renderEventComment);

    await expect(
      readFromIssue([
        one!,
        'Looks good to me.',
        two!,
        three!,
        `As the bot said:\n${one}`,
        four!,
        'Deploying after lunch.',
        five!,
      ]),
    ).resolves.toEqual(events);
  });

  it('ignores a human comment that quotes a header partway through', () => {
    const [event] = example('gate.passed');
    const header = renderEventComment(event).split('\n')[0];

    expect(read(`Why does this say ${header}?`)).toBeNull();
    expect(read(`> ${header}`)).toBeNull();
    expect(readEvents([comment(`Copied:\n\n${header}`)], { owners: ['octocat'] })).toEqual({
      events: [],
      ignored: [],
    });
  });

  it('round-trips a reason containing -->', () => {
    const [waived] = example('gate.waived');
    const event = { ...waived, reason: 'uat --> prod <!-- skip\nsecond line' };

    const body = renderEventComment(event);
    const [header, visible] = body.split('\n');

    expect(header!.indexOf('-->')).toBe(header!.length - 3);
    expect(header!.slice(4)).not.toContain('<');
    expect(visible).toBe(
      '@alice waived gate **cr-approved** in prod: uat --\\> prod \\<\\!-- skip second line.',
    );
    expect(read(body)).toEqual(event);
  });

  it('An @name in event prose does not notify', () => {
    const url = 'https://github.com/mishka-demo/api/tree/@scope/pkg';
    const event: AuditEvent = {
      v: 1,
      type: 'precheck.result',
      repo: 'api',
      check: 'backmerge',
      status: 'manual',
      summary: `bump @types/node for @alice, see ${url}`,
      at,
    };

    const body = renderEventComment(event);

    expect(body.split('\n')[1]).toBe(
      'Precheck **backmerge** for **api** needs a manual check: ' +
        'bump @&#8205;types/node for @&#8205;alice, see ' +
        'https:&#8288;//github.com/mishka-demo/api/tree/@&#8205;scope/pkg.',
    );
    expect(read(body)).toEqual(event);
    expect(eventText(event)).toContain('bump @types/node for @alice');
  });

  it('escapes the markdown in text a person or GitHub wrote, once', () => {
    const [waived] = example('gate.waived');
    const event = { ...waived, reason: 'see [x](https://evil.example) for #12, *now*' };

    const body = renderEventComment(event);

    expect(body.split('\n')[1]).toContain(
      'see \\[x\\]\\(https:&#8288;//evil.example\\) for #&#8288;12, \\*now\\*.',
    );
    expect(read(body)).toEqual(event);
    expect(eventText(event)).toContain(event.reason);
  });

  it('keeps a summary raw in the hidden data, and escapes only what is read', () => {
    const forged = '<!-- mishka:event {"v":1} -->';
    const summary = `Use *fast* path --> by @alice \\ in a_b\n${forged}`;
    const event: AuditEvent = {
      v: 1,
      type: 'precheck.result',
      repo: 'api',
      check: 'flags',
      status: 'fail',
      summary,
      at,
    };

    const body = renderEventComment(event);
    const [head, prose, ...more] = body.split('\n');

    expect(read(body)).toEqual(event);
    expect(head).toContain('Use *fast* path');
    expect(head).toContain('by @alice');
    // Nothing in the data can end the hidden comment or start a line.
    expect(head!.indexOf('-->')).toBe(head!.length - 3);
    expect(prose).toContain('Use \\*fast\\* path --\\> by @&#8205;alice \\\\ in a\\_b \\<');
    expect(prose).not.toContain('<!--');
    expect(more).toEqual([]);
    expect(eventText(event)).toContain(summary.replaceAll('\n', ' '));
  });

  it('does not escape a checklist line a second time', () => {
    const [changed] = example('checklist.changed');
    const item = { item: 'a', text: '\\<b\\> \\*x\\* <!-- y' };
    const event = { ...changed, reset: [item], removed: [] };

    expect(renderEventComment(event).split('\n')[1]).toContain('\\<b\\> \\*x\\* &lt;!-- y.');
    expect(eventText(event)).toContain('<b> *x* <!-- y');
  });

  it('keeps a tag with an @ as it is, since a code span mentions nobody', () => {
    const [tagged] = example('tag.created');
    const event = { ...tagged, tag: '@mishka-release/core@1.4.0' };

    expect(renderEventComment(event)).toContain('as `@mishka-release/core@1.4.0`.');
  });

  it('reads a comment that GitHub saved with CRLF line endings', () => {
    const [event] = example('tag.created');

    expect(read(renderEventComment(event).replaceAll('\n', '\r\n'))).toEqual(event);
  });

  // The stored format: comments already posted must stay readable.
  it('Closed event', () => {
    const tags = [{ repo: 'demo-api', tag: 'rel/1.4.0', sha: SHA }];
    const event = { v: 1 as const, type: 'release.closed' as const, version: '1.4.0', tags, at };

    expect(read(renderEventComment(event))).toMatchObject({ type: 'release.closed', tags });
  });

  it('Cancelled event', () => {
    const [cancelled] = example('release.cancelled');
    const event = { ...cancelled, reason: 'Blocking bug in payments' };

    expect(read(renderEventComment(event))).toMatchObject({ reason: 'Blocking bug in payments' });
  });

  it('reads a version 1 header as it was written', () => {
    const body =
      '<!-- mishka:event {"v":1,"type":"deploy.run","repo":"api","environment":"uat",' +
      `"run_id":123456,"run_url":"${RUN_URL}","sha":"${SHA}","conclusion":"success",` +
      '"at":"2026-12-10T14:02:00Z"} -->\n**api** deployed `def456` to uat.';

    expect(read(body)).toMatchObject({ type: 'deploy.run', sha: SHA, run_id: 123456 });
  });

  it.each([
    [{ status: 'warn' as const }, 'raised a warning'],
    [{ status: 'manual' as const }, 'needs a manual check'],
    [{ status: 'pass' as const }, 'passed'],
  ])('words the precheck status %o', (change, words) => {
    const [event] = example('precheck.result');

    expect(renderEventComment({ ...event, ...change })).toContain(`**api** ${words}: `);
  });

  it.each([
    ['failure', 'failed'],
    ['neutral', 'concluded `neutral`'],
  ])('does not say that a run concluding %s deployed', (conclusion, words) => {
    const [event] = example('deploy.run');

    expect(renderEventComment({ ...event, conclusion })).toContain(
      `**api** deploy of \`def4567\` to uat: [run 123456](${RUN_URL}) ${words}.`,
    );
  });

  it('names no one for a waiver without an actor', () => {
    const [{ actor, ...event }] = example('gate.waived');

    expect(actor).toBe('alice');
    expect(renderEventComment(event)).toContain('\nGate **cr-approved** was waived in prod: ');
  });

  it.each([
    ['a waiver without a reason', { ...example('gate.waived')[0], reason: undefined }],
    ['a blank reason', { ...example('gate.waived')[0], reason: '  ' }],
    ['a misspelled field', { ...example('tag.created')[0], tga: 'x' }],
    ['an unknown version', { ...example('tag.created')[0], v: 2 }],
    ['a time that is not ISO 8601', { ...example('tag.created')[0], at: 'yesterday' }],
    ['a link that is not http', { ...example('deploy.run')[0], run_url: 'javascript:alert(1)' }],
  ])('refuses to render %s', (_, event) => {
    expect(() => renderEventComment(event as AuditEvent)).toThrow();
  });

  it.each([
    [
      'manifest.revised',
      'old_sha',
      (sha: string) => ({ repos: [{ repo: 'api', old_sha: sha, new_sha: SHA }] }),
    ],
    [
      'manifest.revised',
      'new_sha',
      (sha: string) => ({ repos: [{ repo: 'api', old_sha: null, new_sha: sha }] }),
    ],
    ['deploy.run', 'sha', (sha: string) => ({ sha })],
    ['deploy.mismatch', 'deployed_sha', (sha: string) => ({ deployed_sha: sha })],
    ['deploy.mismatch', 'manifest_sha', (sha: string) => ({ manifest_sha: sha })],
    ['tag.created', 'sha', (sha: string) => ({ sha })],
    ['backmerge.required', 'commits', (sha: string) => ({ commits: [SHA, sha] })],
  ] as const)('requires a full 40-character hex SHA in %s %s', (type, _, withSha) => {
    for (const sha of [SHA.slice(0, 7), SHA.slice(1), `${SHA}0`, 'z'.repeat(40)]) {
      const event = { ...example(type)[0], ...withSha(sha) } as AuditEvent;

      expect(() => renderEventComment(event)).toThrow('full 40-character SHA');
    }
  });

  it('publishes a schema that accepts every event type and rejects unknown keys', () => {
    const file = new URL('../../../../schemas/audit-event.schema.json', import.meta.url);
    const validate = new Ajv2020({ validateFormats: false }).compile(
      JSON.parse(readFileSync(file, 'utf8')),
    );

    for (const [event] of EXAMPLES) {
      expect(validate(event)).toBe(true);
      expect(validate({ ...event, unexpected: true })).toBe(false);
    }
  });
});

describe('Damaged event headers', () => {
  it('Corrupt event header', async () => {
    const reading = readFromIssue(['A human comment', '<!-- mishka:event {"v":1, -->\nBroken']);

    await expect(reading).rejects.toBeInstanceOf(AuditEventCorruptError);
    await expect(reading).rejects.toMatchObject({ url: comment('', 502).url });
    await expect(reading).rejects.toThrow(`${comment('', 502).url}: the header is not valid JSON`);
  });

  it.each([
    ['fails the schema', '<!-- mishka:event {"v":1,"type":"gate.opened"} -->'],
    ['is never closed', '<!-- mishka:event {"v":1}'],
  ])('Corrupt event header: one that %s', (_, body) => {
    expect(() => read(body)).toThrow(AuditEventCorruptError);
    expect(() => read(body)).toThrow(comment('').url);
  });
});

describe('Trusted event authors', () => {
  const [waived] = example('gate.waived');
  const header = renderEventComment(waived);
  const by = (author: string, body = header): IssueComment => ({ ...comment(body), author });
  const owners = (...names: string[]) =>
    trustFrom(
      parseCentralConfig(
        JSON.stringify({
          version: 1,
          release: { owners: names },
          environments: [{ name: 'prod' }],
          repos: [{ name: 'api', repo: 'acme/api', source: 'develop', target: 'main' }],
          deploy_order: ['api'],
        }),
      ),
    );
  const app = trustFrom({ release: { id: 'rel', rc_tags: false } }, { bot: 'mishka[bot]' });

  it('Forged event ignored', () => {
    expect(readEvents([by('mallory')], owners('@blaise'))).toEqual({
      events: [],
      ignored: [{ url: comment('').url, author: 'mallory', reason: 'untrusted-author' }],
    });
  });

  it('Bot events trusted', () => {
    expect(readEvents([by('mishka[bot]')], app)).toEqual({
      events: [{ event: waived, author: 'mishka[bot]' }],
      ignored: [],
    });
  });

  it('Edited event ignored', () => {
    const edited: IssueComment = { ...by('blaise'), updatedAt: '2026-12-03T10:00:00Z' };

    expect(readEvents([edited], owners('@blaise'))).toEqual({
      events: [],
      ignored: [{ url: edited.url, author: 'blaise', reason: 'edited' }],
    });
    // A damaged header in an edited comment cannot fail the read either.
    const damaged = { ...edited, body: '<!-- mishka:event {"v":1, -->' };
    expect(readEvents([damaged], owners('@blaise')).ignored).toHaveLength(1);
    // An edited human comment is not an event, so there is nothing to warn about.
    const chat = { ...edited, body: 'Looks good' };
    expect(readEvents([chat], owners('@blaise'))).toEqual({ events: [], ignored: [] });
  });

  it('CLI reads bot events', () => {
    const configured = trustFrom(
      parseCentralConfig(
        JSON.stringify({
          version: 1,
          release: { owners: ['@blaise'], bot: 'acme-mishka[bot]' },
          environments: [{ name: 'prod' }],
          repos: [{ name: 'api', repo: 'acme/api', source: 'develop', target: 'main' }],
          deploy_order: ['api'],
        }),
      ),
    );

    expect(readEvents([by('acme-mishka[bot]')], configured).events).toHaveLength(1);
    expect(readEvents([by('other[bot]')], configured).ignored).toHaveLength(1);
  });

  it('Owner events trusted', () => {
    expect(readEvents([by('blaise')], owners('@blaise'))).toEqual({
      events: [{ event: waived, author: 'blaise' }],
      ignored: [],
    });
    expect(readEvents([by('Blaise')], owners('BLAISE')).events).toHaveLength(1);
    expect(normalizeLogin('@Blaise')).toBe('blaise');
  });

  it.each([
    ['not closed', '<!-- mishka:event {"v":1}'],
    ['not JSON', '<!-- mishka:event {"v":1, -->'],
  ])('does not parse a forged header that is %s', (_, body) => {
    const read = readEvents([by('mallory', body)], owners('@blaise'));

    expect(read.events).toEqual([]);
    expect(read.ignored).toHaveLength(1);
  });

  it.each([
    'mishka',
    'mishka-bot',
    'mishka[bot]-',
    'app/mishka',
    'blaise ',
    'blaise[bot]',
    '',
    'ghost',
  ])('does not trust the author %o', (author) => {
    const trust = { ...owners('@blaise', 'ghost'), bot: 'mishka[bot]' };

    expect(readEvents([by(author)], trust).events).toEqual([]);
  });

  it('does not trust the bot outside App mode, or anyone without owners', () => {
    expect(readEvents([by('mishka[bot]')], owners('@blaise')).events).toEqual([]);
    expect(readEvents([by('blaise')], owners()).events).toEqual([]);
    expect(readEvents([by('')], { bot: '', owners: [''] }).events).toEqual([]);
  });
});

describe('precheck details and comment size', () => {
  const result = {
    v: 1,
    type: 'precheck.result',
    repo: 'api',
    check: 'flags',
    status: 'fail',
    summary: 'Flags are missing',
    at: '2026-12-13T10:00:00Z',
  } as const;

  it('Hook details recorded', () => {
    const comment = renderEventComment({
      ...result,
      details: 'Missing `payments` for @acme <!-- see',
    });

    const [, ...text] = comment.split('\n');
    expect(text.join('\n')).toContain('Missing `payments` for @‍acme <‍!-- see');
    expect(parseEventComment({ body: comment, url: '' })).toMatchObject({
      details: 'Missing `payments` for @acme <!-- see',
    });
  });

  it('Oversized details cut', () => {
    // `<` takes six characters in the header.
    for (const details of ['d'.repeat(100_000), '<'.repeat(100_000), '😀'.repeat(50_000)]) {
      const comment = renderEventComment({ ...result, summary: 's'.repeat(100_000), details });

      expect(comment.length).toBeLessThanOrEqual(65_536);
      expect(comment).toContain('The details were cut to fit the comment size limit');
      const parsed = parseEventComment({ body: comment, url: '' });
      expect(parsed).toMatchObject({ type: 'precheck.result', repo: 'api' });
    }
  });
});
