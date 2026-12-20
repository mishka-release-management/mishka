import { readFileSync } from 'node:fs';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  buildDeployView,
  mergeCheckboxState,
  parseCentralConfig,
  readItems,
  readSection,
  renderEventComment,
  renderIssueBody,
  renderSections,
  rerenderSection,
  sectionOrder,
  type Manifest,
  type PrechecksView,
  type RenderedSection,
  type TestingView,
} from '../../src/index.js';

const at = '2026-12-10T14:02:00Z';

/** A manual precheck whose fact is the list of migration files. */
const migrations = (...files: string[]): PrechecksView => ({
  repos: [
    {
      name: 'api',
      items: [
        {
          id: 'precheck:api:migrations',
          fact: files.join('\n'),
          status: 'manual',
          label: 'Migrations reviewed',
          summary: files.join(', '),
        },
      ],
    },
  ],
});

const pr = (number: number, title = `PR ${number}`) => ({
  number,
  title,
  author: 'ada',
  url: `https://github.com/acme/web/pull/${number}`,
  id: `testing:web:pr-${number}`,
  fact: String(number),
});

const testing = (...prs: TestingView['repos'][number]['prs']): TestingView => ({
  repos: [{ name: 'web', prs }],
});

/** Ticks an item the way a person does in the browser. */
const tick = (body: string, id: string) =>
  body.replace(`- [ ] <!-- mishka:item ${id} `, `- [x] <!-- mishka:item ${id} `);

/** Writes the only section of a rendered view into the body. */
function rerender(body: string, [section]: RenderedSection[]) {
  return rerenderSection(body, section!.id, section!.content, {
    order: [section!.id],
    at,
    actor: 'ada',
  });
}

describe('checkbox state', () => {
  it('Ticked box survives a refresh', () => {
    const view = migrations('0007_add_retries.sql');
    const body = tick(renderIssueBody('prechecks', view), 'precheck:api:migrations');

    const result = rerender(body, renderSections('prechecks', view));

    expect(result).toEqual({ body });
    expect(readItems(result.body).get('precheck:api:migrations')!.checked).toBe(true);
  });

  it('Fact changed under a ticked box', () => {
    const before = migrations('0007_add_retries.sql');
    const body = tick(renderIssueBody('prechecks', before), 'precheck:api:migrations');
    const after = migrations('0007_add_retries.sql', '0008_index_orders.sql');

    const result = rerender(body, renderSections('prechecks', after));

    expect(result.body).toContain('- [ ] <!-- mishka:item precheck:api:migrations ');
    expect(result.body).toContain('0007\\_add\\_retries.sql, 0008\\_index\\_orders.sql');
    expect(result.event).toEqual({
      v: 1,
      type: 'checklist.changed',
      section: 'precheck:api',
      reset: [
        { item: 'precheck:api:migrations', text: 'Migrations reviewed: 0007\\_add\\_retries.sql' },
      ],
      removed: [],
      at,
      actor: 'ada',
    });
    expect(renderEventComment(result.event!)).toContain(
      'was reset because what it checks changed: Migrations reviewed: 0007\\_add\\_retries.sql.',
    );
    // Running it again records nothing and writes nothing.
    expect(rerender(result.body, renderSections('prechecks', after))).toEqual({
      body: result.body,
    });
  });

  it('Item removed', () => {
    const body = tick(renderIssueBody('testing', testing(pr(12), pr(14))), 'testing:web:pr-14');

    const result = rerender(body, renderSections('testing', testing(pr(12))));

    expect(result.body).not.toContain('testing:web:pr-14');
    expect(result.event).toMatchObject({
      type: 'checklist.changed',
      section: 'testing:web',
      reset: [],
      removed: [{ item: 'testing:web:pr-14' }],
    });
    expect(renderEventComment(result.event!)).toContain(
      'In **testing:web**, 1 ticked item was removed: ' +
        '[#14](https://github.com/acme/web/pull/14) PR 14 (by ada).',
    );
    expect(rerender(result.body, renderSections('testing', testing(pr(12))))).toEqual({
      body: result.body,
    });
  });

  it('Marker text inside a value', () => {
    const marker = '<!-- mishka:item testing:web:pr-14 000000000000 -->';
    const titles = [marker, `x\r\n- [x] ${marker}`, `x\u2028- [x] ${marker}`];
    const fixture = parseCentralConfig(
      readFileSync(new URL('../fixtures/config/deploy-checklist.yml', import.meta.url), 'utf8'),
      'mishka.yml',
    );
    const note = { workflow: 'deploy.yml', inputs: { note: `x\r\n- [x] ${marker}` } };
    const config = {
      ...fixture,
      repos: fixture.repos.map((repo) => (repo.name === 'api' ? { ...repo, deploy: note } : repo)),
    };
    const manifest: Manifest = { v: 1, rev: 1, env: 'uat', repos: {} };

    const [deploy] = renderSections('deploy', buildDeployView(config, manifest));
    const [web] = renderSections(
      'testing',
      testing(...titles.map((title, index) => pr(20 + index, title))),
    );

    // The code span holds the marker as it is, partway through the line.
    expect(deploy!.content).toContain(marker);
    expect([...readItems(deploy!.content).keys()]).toEqual([
      'deploy:uat:api',
      'deploy:uat:web',
      'deploy:uat:worker',
    ]);
    expect([...readItems(web!.content).keys()]).toEqual(
      titles.map((_, i) => `testing:web:pr-${20 + i}`),
    );
    expect([...readItems(`see - [x] ${marker}\n- [x] \`${marker}\``)]).toEqual([]);
  });

  it('ticks an item again whatever its text, bullet or line endings became', () => {
    const view = migrations('0007_add_retries.sql');
    const edited = tick(renderIssueBody('prechecks', view), 'precheck:api:migrations')
      .replace('- [x]', '  * [X]')
      .replace('Migrations reviewed', 'Checked by Ada')
      .replaceAll('\n', '\r\n');

    const result = rerender(edited, renderSections('prechecks', view));

    expect(result.event).toBeUndefined();
    expect(result.body).toContain('\r\n- [x] <!-- mishka:item precheck:api:migrations ');
    expect(result.body).toContain('--> Migrations reviewed: ');
  });

  it('keeps a tick that only one of two lines with the same ID has', () => {
    const line = (mark: string) => `- [${mark}] <!-- mishka:item a 0123456789ab --> A\n`;

    expect(mergeCheckboxState(line('x') + line(' '), line(' ')).content).toBe(line('x'));
    expect(mergeCheckboxState(line(' ') + line('x'), line(' ')).content).toBe(line('x'));
  });

  it('writes a section the body does not have yet as rendered', () => {
    const view = testing(pr(12));
    const [section] = renderSections('testing', view);

    const result = rerenderSection('## Testing\n', section!.id, section!.content, {
      order: sectionOrder('testing', view),
      at,
    });

    expect(result.event).toBeUndefined();
    expect(readSection(result.body, 'testing:web')).toBe(section!.content);
  });

  it.each([
    ['plain text', 'y'.repeat(400), /y…$/],
    ['a code span cut open', `${'y'.repeat(150)} \`@acme/web ${'z'.repeat(100)}\``, /y…$/],
    ['an escaped backtick', `\\\`${'y'.repeat(400)}`, /y…$/],
    ['an escape cut in half', `${'y'.repeat(198)}\\_${'z'.repeat(10)}`, /y…$/],
    ['an entity cut in half', `${'y'.repeat(195)}#&#8288;1${'z'.repeat(10)}`, /y#…$/],
    ['no text', '', /^a$/],
  ])('records %s as a short excerpt', (_name, text, expected) => {
    const body = `<!-- mishka:begin s -->\n- [x] <!-- mishka:item a 0123456789ab --> ${text}\n<!-- mishka:end s -->`;

    const { event } = rerenderSection(body, 's', '', { order: ['s'], at });

    const [removed] = (event as Extract<typeof event, { type: 'checklist.changed' }>)!.removed;
    expect(removed!.text).toMatch(expected);
    expect(removed!.text.length).toBeLessThanOrEqual(200);
    expect(removed!.text.replaceAll('\\`', '')).not.toContain('`');
  });

  it('Property test', () => {
    const part = fc.string({
      unit: fc.constantFrom(...'abcXYZ019._-'),
      minLength: 1,
      maxLength: 6,
    });
    const id = fc.array(part, { minLength: 1, maxLength: 3 }).map((parts) => parts.join(':'));
    const words = fc.oneof(
      fc.string({ unit: 'grapheme' }),
      fc.constantFrom(
        'x\n- [x] <!-- mishka:item a 0123456789ab -->',
        '<!-- mishka:end precheck:api -->',
        'a\u2028b',
        '`',
      ),
    );
    const items = fc.uniqueArray(
      fc.record({
        id,
        fact: fc.string(),
        label: words,
        newLabel: words,
        ticked: fc.boolean(),
        change: fc.constantFrom('none', 'fact', 'removed', 'added'),
      }),
      { selector: (item) => item.id, maxLength: 8 },
    );
    type Item = typeof items extends fc.Arbitrary<(infer Value)[]> ? Value : never;

    const content = (list: Item[], next: boolean) => {
      const view: PrechecksView = {
        repos: [
          {
            name: 'api',
            items: list.map((item) => ({
              id: item.id,
              fact: next && item.change === 'fact' ? `${item.fact}!` : item.fact,
              status: 'manual',
              label: next ? item.newLabel : item.label,
              summary: '',
            })),
          },
        ],
      };
      return renderSections('prechecks', view)[0]!.content;
    };

    fc.assert(
      fc.property(items, fc.boolean(), fc.constantFrom('\n', '\r\n'), (all, reverse, eol) => {
        const before = all.filter((item) => item.change !== 'added');
        const after = all.filter((item) => item.change !== 'removed');
        if (reverse) after.reverse();
        const order = ['precheck:api'];

        let body = rerenderSection('', 'precheck:api', content(before, false), { order, at }).body;
        for (const item of before) if (item.ticked) body = tick(body, item.id);
        const result = rerenderSection(
          body.replaceAll('\n', eol),
          'precheck:api',
          content(after, true),
          {
            order,
            at,
          },
        );

        const section = readSection(result.body, 'precheck:api')!;
        const merged = readItems(section);
        expect([...merged.keys()]).toEqual(after.map((item) => item.id));
        for (const item of after) {
          expect(merged.get(item.id)!.checked).toBe(item.ticked && item.change === 'none');
        }
        // Nothing but the ticks differs from what was rendered.
        expect(section.replaceAll('\r\n', '\n').replaceAll('- [x] <!--', '- [ ] <!--')).toBe(
          content(after, true),
        );

        const lost = (change: string) =>
          before.filter((item) => item.ticked && item.change === change).map((item) => item.id);
        const event = result.event as Extract<typeof result.event, { type: 'checklist.changed' }>;
        expect(event?.reset.map((entry) => entry.item) ?? []).toEqual(lost('fact'));
        expect(event?.removed.map((entry) => entry.item) ?? []).toEqual(lost('removed'));
        expect(event === undefined).toBe(lost('fact').length + lost('removed').length === 0);
      }),
      { numRuns: 1000 },
    );
  });
});
