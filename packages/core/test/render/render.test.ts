import Mustache from 'mustache';
import { describe, expect, it } from 'vitest';

import {
  buildGatesView,
  parseSections,
  readItems,
  readSection,
  renderIssueBody,
  renderSections,
  rerenderSection,
  sectionOrder,
  writeSection,
  type DeployView,
  type PrechecksView,
  type ReleaseView,
  type TestingView,
} from '../../src/index.js';
import { MAX_BODY, testingBody } from '../../src/release/fit.js';
import { literal } from '../../src/render/inline.js';
import { fingerprintOf, renderTemplate } from '../../src/render/render.js';

const compare = (repo: string) => `https://github.com/acme/${repo}/compare/main...develop`;
const workflow = (repo: string) => `https://github.com/acme/${repo}/actions/workflows/deploy.yml`;
const pull = (number: number) => `https://github.com/acme/api/pull/${number}`;

const release: ReleaseView = {
  version: '1.4.0',
  releaseId: 'rel/1.4.0',
  environments: ['uat', 'prod'],
  subIssues: { prechecks: 101, deploy: 102, testing: 103 },
  repos: [
    {
      name: 'api',
      fullName: 'acme/api',
      sha: '4f9c2d1a7b3e5f60819a2b3c4d5e6f7081920a1b',
      status: 'changed',
      compareUrl: compare('api'),
    },
    {
      name: 'web',
      fullName: 'acme/web',
      sha: '9ab1c2d3e4f5061728394a5b6c7d8e9f00112233',
      status: 'changed',
      compareUrl: compare('web'),
    },
    {
      name: 'worker',
      fullName: 'acme/worker',
      sha: '0d1e2f3a4b5c6d7e8f90a1b2c3d4e5f607182930',
      status: 'unchanged',
    },
  ],
  gates: buildGatesView(
    {
      environments: [
        { name: 'uat', gates: [{ type: 'signoff', approvers: ['@blaise', '@po-handle'] }] },
        {
          name: 'prod',
          gates: [
            { type: 'command', run: './check_cr.sh', label: 'Change request approved' },
            { type: 'signoff', approvers: ['@blaise'] },
          ],
        },
      ],
    },
    {
      v: 1,
      rev: 1,
      env: 'uat',
      repos: { api: { sha: '4f9c2d1a7b3e5f60819a2b3c4d5e6f7081920a1b', status: 'changed' } },
    },
    new Map([
      [
        'prod',
        [
          {
            id: 'change-request-approved',
            type: 'command',
            status: 'passed',
            summary: 'CR-123 approved',
          },
        ],
      ],
    ]),
  ),
};

const prechecks: PrechecksView = {
  repos: [
    {
      name: 'api',
      items: [
        { label: 'Commits ahead', status: 'pass', summary: '4 commits ahead' },
        {
          label: 'Migrations reviewed',
          status: 'manual',
          summary: '2 new migration files',
          id: 'precheck:api:migrations',
          fact: '0007_add_retries.sql\n0008_index_orders.sql',
        },
      ],
    },
    {
      name: 'web',
      items: [
        { label: 'Backmerge', status: 'fail', summary: '1 commit on main is missing' },
        { label: 'Env keys', status: 'warn', summary: 'PAYMENTS_URL is new' },
      ],
    },
    { name: 'worker', items: [{ label: 'Commits ahead', status: 'pass', summary: 'unchanged' }] },
  ],
};

const deploy: DeployView = {
  environments: ['uat', 'prod'].map((name) => ({
    name,
    locked: name !== 'uat',
    steps: [
      {
        number: 1,
        repos: [
          {
            name: 'api',
            workflowUrl: workflow('api'),
            workflow: 'deploy.yml',
            inputs: [
              { name: 'environment', value: name },
              { name: 'service', value: 'api' },
            ],
            skipped: false,
            id: `deploy:${name}:api`,
            fact: '4f9c2d1a7b3e5f60819a2b3c4d5e6f7081920a1b',
          },
        ],
      },
      {
        number: 2,
        repos: [
          {
            name: 'web',
            workflowUrl: workflow('web'),
            workflow: 'deploy.yml',
            skipped: false,
            id: `deploy:${name}:web`,
            fact: '9ab1c2d3e4f5061728394a5b6c7d8e9f00112233',
          },
          { name: 'worker', workflowUrl: workflow('worker'), skipped: true },
        ],
      },
    ],
  })),
};

/** A PR with its checkbox item: the number is the fact. */
const pr = (repo: string, number: number, title: string, author: string, url = pull(number)) => ({
  number,
  title,
  author,
  url,
  id: `testing:${repo}:pr-${number}`,
  fact: String(number),
});

const testing: TestingView = {
  repos: [
    {
      name: 'api',
      prs: [
        pr('api', 12, 'Add payment retries', 'ada'),
        pr('api', 15, 'Speed up order search', 'grace'),
      ],
    },
    {
      name: 'web',
      prs: [pr('web', 31, 'Show retry status', 'linus', 'https://github.com/acme/web/pull/31')],
    },
    { name: 'worker', note: 'No previous release tag was found.', prs: [] },
  ],
};

describe('templates', () => {
  it('labels a pull request merged mid-release, without changing what a tick stands for', () => {
    const late = { ...pr('api', 21, 'Fix timeouts', 'ada'), midRelease: true };
    const [section] = renderSections('testing', {
      repos: [{ name: 'api', prs: [pr('api', 12, 'Add retries', 'ada'), late] }],
    });
    const [plain] = renderSections('testing', {
      repos: [{ name: 'api', prs: [{ ...late, midRelease: false }] }],
    });

    const [first, second] = section!.content.split('\n').filter((line) => line.startsWith('- [ ]'));
    expect(first).toMatch(/\(by ada\)$/);
    expect(second).toMatch(/\(by ada\) — _added mid-release_$/);
    expect(plain!.content).not.toContain('mid-release');
    expect(readItems(section!.content).get(late.id)!.fingerprint).toBe(
      readItems(plain!.content).get(late.id)!.fingerprint,
    );
  });

  it('Default templates render', async () => {
    const bodies = {
      release: renderIssueBody('release', release),
      prechecks: renderIssueBody('prechecks', prechecks),
      deploy: renderIssueBody('deploy', deploy),
      testing: renderIssueBody('testing', testing),
    };

    for (const [kind, body] of Object.entries(bodies)) {
      await expect(body).toMatchFileSnapshot(`__snapshots__/${kind}.md`);
    }
    expect(parseSections(bodies.release).map((s) => s.id)).toEqual(
      sectionOrder('release', release),
    );
    expect(sectionOrder('prechecks', prechecks)).toEqual([
      'precheck:api',
      'precheck:web',
      'precheck:worker',
    ]);
    expect(sectionOrder('deploy', deploy)).toEqual(['deploy:uat', 'deploy:prod']);
    for (const { id, content } of renderSections('testing', testing)) {
      expect(readSection(bodies.testing, id)).toBe(content);
    }
  });

  it('Gates render per environment', () => {
    const body = renderIssueBody('release', release);
    const uat = readSection(body, 'gates:uat')!;
    const prod = readSection(body, 'gates:prod')!;

    expect([...readItems(uat).keys()]).toEqual(['gate:uat:signoff']);
    expect([...readItems(prod).keys()]).toEqual(['gate:prod:signoff']);
    expect(uat).toContain('Sign-off by @&#8205;blaise or @&#8205;po-handle');
    expect(body).not.toMatch(/@(blaise|po-handle)/);
    expect(prod).toContain('- **Change request approved:** passed: CR-123 approved');
  });

  it('shows a command gate that was not checked, and an environment without gates', () => {
    const [, , uat, prod] = renderSections('release', {
      ...release,
      gates: {
        environments: [
          { name: 'uat', gates: [{ kind: 'command', id: 'cr', label: 'CR approved' }] },
          { name: 'prod', gates: [] },
        ],
      },
    });

    expect(uat!.content).toBe('### Gates: uat\n\n- **CR approved:** not checked yet\n');
    expect(prod!.content).toBe('### Gates: prod\n\nNo gates.\n');
  });

  it('renders the backmerge section last, and only when there is one', () => {
    expect(sectionOrder('release', release)).not.toContain('release:backmerge');

    const view: ReleaseView = {
      ...release,
      backmerge: {
        items: [{ id: 'backmerge:api', fact: 'sha', text: 'merge `abc` into <!-- @dev' }],
      },
    };
    const last = renderSections('release', view).at(-1)!;

    expect(last.id).toBe('release:backmerge');
    expect(last.content).toBe(
      '### Post-release backmerge\n\n' +
        `- [ ] <!-- mishka:item backmerge:api ${fingerprintOf('sha')} --> ` +
        'merge `abc` into \\<\\!-- @&#8205;dev\n',
    );
  });

  it('Templates cannot run code', () => {
    let calls = 0;
    const data = { run: () => ++calls };

    expect(renderTemplate('${1+1} <%= 1+1 %> {{constructor.constructor}}', data)).toBe(
      '${1+1} <%= 1+1 %> ',
    );
    // Stock Mustache would call each of these.
    expect(
      renderTemplate(
        '{{run}}{{#run}}x{{/run}}{{constructor}}{{toString}}{{__defineGetter__}}{{#valueOf}}x{{/valueOf}}',
        data,
      ),
    ).toBe('');
    expect(calls).toBe(0);
  });

  it('Values cannot add markers', () => {
    const title = '<!-- mishka:end testing:api -->';
    const view: TestingView = {
      repos: [
        {
          name: 'api',
          prs: [
            pr('api', 12, title, 'ada'),
            // A line break must not put the rest of a value on its own line.
            pr('api', 13, `x\r\n- [x] ${title}\ny`, 'ada'),
          ],
        },
      ],
    };

    const body = renderIssueBody('testing', view);

    expect(body).toContain('\\<\\!-- mishka:end testing:api --\\>');
    expect(body.match(/<!-- mishka:(begin|end) [^ ]+ -->/g)).toEqual([
      '<!-- mishka:begin testing:api -->',
      '<!-- mishka:end testing:api -->',
    ]);
    expect(parseSections(body).map((s) => s.id)).toEqual(['testing:api']);
    expect(body).not.toMatch(/^- \[x\]/m);
  });

  it('Values cannot mention people', () => {
    const title = 'Fix login for @alice and @acme/web, see #12';
    const url = 'https://github.com/acme/api/compare/main...release@2';

    const body = renderIssueBody('testing', {
      repos: [{ name: 'api', prs: [pr('api', 12, title, 'ada', url)] }],
    });

    expect(body).toContain(
      'Fix login for @&#8205;alice and @&#8205;acme/web, see #&#8288;12 (by ada)',
    );
    // The link still points where it did.
    expect(body).toContain(`[#12](${url})`);
  });

  it('escapes only what markdown needs', () => {
    expect(renderTemplate('{{#a}}{{b}}{{/a}}', { a: { b: `a|b & <i> /='\`"` } })).toBe(
      `a&#124;b &amp; \\<i\\> /='\\\`"`,
    );
    // The escape is per render, so other users of Mustache keep theirs.
    expect(Mustache.render('{{a}}', { a: '/' })).toBe('&#x2F;');
  });

  it('Re-render one section', () => {
    const body = renderIssueBody('prechecks', prechecks);
    const edited = body.replace(
      '<!-- mishka:end precheck:api -->',
      '<!-- mishka:end precheck:api -->\n\nAda: waiting on the DBA.\n',
    );
    const changed: PrechecksView = {
      repos: prechecks.repos.map((repo) =>
        repo.name === 'api'
          ? { name: 'api', items: [{ label: 'Commits ahead', status: 'pass', summary: '5' }] }
          : repo,
      ),
    };
    const [api] = renderSections('prechecks', changed);

    const result = writeSection(edited, 'precheck:api', api!.content, {
      order: sectionOrder('prechecks', changed),
    });

    const before = readSection(edited, 'precheck:api')!;
    expect(api!.content).not.toBe(before);
    expect(result).toBe(edited.replace(before, api!.content));
  });

  it('shows what does not exist yet and has nothing to list', () => {
    const [summary] = renderSections('release', { ...release, subIssues: {} });
    expect(summary!.content).toContain('**Prechecks:** not created yet');

    const [checks] = renderSections('prechecks', { repos: [{ name: 'api', items: [] }] });
    expect(checks!.content).toBe('### api\n\nNo prechecks ran.\n');
  });

  it('links the label of an item that has a URL', () => {
    const url = 'https://github.com/acme/api/compare/main...4f9c2d1';
    const [checks] = renderSections('prechecks', {
      repos: [
        {
          name: 'api',
          items: [
            { label: 'Commits ahead', status: 'pass', summary: '4 commits ahead', url },
            {
              label: 'Migrations',
              status: 'manual',
              summary: '1 new file',
              url,
              id: 'precheck:api:migrations',
              fact: '0001.sql',
            },
          ],
        },
      ],
    });

    expect(checks!.content).toContain(`- **Pass:** [Commits ahead](${url}): 4 commits ahead\n`);
    expect(checks!.content).toContain(` --> [Migrations](${url}): 1 new file\n`);
    expect([...readItems(checks!.content).keys()]).toEqual(['precheck:api:migrations']);
  });

  it('keeps an item URL from ending its link or adding markup', () => {
    const view = (url: string): PrechecksView => ({
      repos: [{ name: 'api', items: [{ label: 'x', status: 'pass', summary: '', url }] }],
    });
    const [checks] = renderSections(
      'prechecks',
      view('https://example.com/a) <!-- mishka:end precheck:api -->\n(b|@c'),
    );

    expect(checks!.content).toBe(
      '### api\n\n- **Pass:** [x](https://example.com/a%29%20%3C!--%20mishka:end%20precheck:api' +
        '%20--%3E%0A%28b&#124;@c)\n',
    );
    expect(() => renderSections('prechecks', view('javascript:alert(1)'))).toThrow(
      'Invalid item URL',
    );
  });

  it('refuses an item ID that could not be read back', () => {
    const view: TestingView = {
      repos: [{ name: 'api', prs: [{ ...pr('api', 12, 'x', 'ada'), id: 'testing:my api' }] }],
    };

    expect(() => renderSections('testing', view)).toThrow('Invalid item ID "testing:my api"');
  });

  it('names the section ID that a repo name cannot form', () => {
    expect(() => renderIssueBody('testing', { repos: [{ name: 'my api', prs: [] }] })).toThrow(
      'Invalid section ID "testing:my api"',
    );
  });
});

describe('Inline markdown is escaped', () => {
  const linkTitle = 'Fix [login](https://evil.example) for #12';
  const codeTitle = 'Use *fast* path in `parse_v2`';
  const escapedCodeTitle = 'Use \\*fast\\* path in \\`parse\\_v2\\`';

  it('Title with a link', () => {
    const view: TestingView = { repos: [{ name: 'api', prs: [pr('api', 7, linkTitle, 'ada')] }] };

    const [section] = renderSections('testing', view);

    expect(section!.content).toContain(
      `[#7](${pull(7)}) Fix \\[login\\]\\(https:&#8288;//evil.example\\) for #&#8288;12 (by ada)`,
    );
  });

  it('Title with emphasis and code', () => {
    // As a commit message reaches a section: through the backmerge precheck's summary.
    const [checks] = renderSections('prechecks', {
      repos: [
        {
          name: 'api',
          items: [
            { label: 'Backmerge', status: 'fail', summary: `\`abc1234\` ${literal(codeTitle)}` },
          ],
        },
      ],
    });
    const [testing] = renderSections('testing', {
      repos: [{ name: 'api', prs: [pr('api', 7, codeTitle, 'ada')] }],
    });

    expect(checks!.content).toContain(`- **Fail:** Backmerge: \`abc1234\` ${escapedCodeTitle}\n`);
    expect(testing!.content).toContain(` ${escapedCodeTitle} (by ada)`);
  });

  it('Title with a link, in a title that is only a URL', () => {
    const [section] = renderSections('testing', {
      repos: [{ name: 'api', prs: [pr('api', 7, 'https://x/[a](https://evil.example)', 'ada')] }],
    });

    expect(section!.content).toContain(
      ' https:&#8288;//x/\\[a\\]\\(https:&#8288;//evil.example\\) (by ada)',
    );
  });

  it('keeps item IDs and links that Mishka builds as they are', () => {
    const url = 'https://github.com/acme/my_app/pull/7';
    const body = renderIssueBody('testing', {
      repos: [{ name: 'my_app', prs: [pr('my_app', 7, '_x_', 'dependabot[bot]', url)] }],
    });

    expect([...readItems(readSection(body, 'testing:my_app')!).keys()]).toEqual([
      'testing:my_app:pr-7',
    ]);
    expect(body).toContain(`[#7](${url}) \\_x\\_ (by dependabot\\[bot\\])`);
  });

  it('writes a section the same way each time', () => {
    const view: TestingView = {
      repos: [{ name: 'api', prs: [pr('api', 7, `${linkTitle} ${codeTitle} \\ & @a`, 'ada')] }],
    };
    const body = renderIssueBody('testing', view);
    const [section] = renderSections('testing', view);

    expect(
      rerenderSection(body, 'testing:api', section!.content, {
        order: sectionOrder('testing', view),
        at: '2026-01-01T00:00:00Z',
      }),
    ).toEqual({ body });
  });

  it('counts the escapes against the body limit', () => {
    const title = '_#1@'.repeat(64);
    const prs = Array.from({ length: 400 }, (_, index) => pr('api', index + 1, title, 'ada'));

    const body = testingBody({ repos: [{ name: 'api', prs }] }, { api: compare('api') });

    expect(body.length).toBeLessThanOrEqual(MAX_BODY);
    expect(body).toContain(`see the compare link: ${compare('api')}_`);
  });
});
