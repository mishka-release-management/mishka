import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import {
  buildDeployView,
  mergeCheckboxState,
  parseCentralConfig,
  parseSections,
  readSection,
  renderIssueBody,
  renderSections,
  writeSection,
  type Manifest,
  type ResolvedConfig,
} from '../../src/index.js';

const config = parseCentralConfig(
  readFileSync(new URL('../fixtures/config/deploy-checklist.yml', import.meta.url), 'utf8'),
  'mishka.yml',
);

const sha = '4f9c2d1a7b3e5f60819a2b3c4d5e6f7081920a1b';
const manifest = (...unchanged: string[]): Manifest => ({
  v: 1,
  rev: 1,
  env: 'uat',
  repos: Object.fromEntries(
    config.repos.map(({ name }) => [
      name,
      { sha, status: unchanged.includes(name) ? 'unchanged' : 'changed' },
    ]),
  ),
});

const link = (repo: string, file: string) =>
  `[${repo}](https://github.com/acme/${repo}/actions/workflows/${file})`;

/** The box in front of a repo to deploy; its fingerprint is that of `sha`. */
const box = (repo: string, env = 'uat') =>
  `- [ ] <!-- mishka:item deploy:${env}:${repo} 236eaedb2ac7 -->`;

function uat(from: ResolvedConfig, release: Manifest = manifest()): string {
  const sections = renderSections('deploy', buildDeployView(from, release));
  return sections.find(({ id }) => id === 'deploy:uat')!.content;
}

/** The fixture with one repo's `deploy` block changed. */
const withDeploy = (name: string, deploy: ResolvedConfig['repos'][number]['deploy']) => ({
  ...config,
  repos: config.repos.map((repo) => (repo.name === name ? { ...repo, deploy } : repo)),
});

describe('deploy checklist', () => {
  it('Sequential and parallel steps', () => {
    expect(uat(config)).toBe(
      [
        '### uat',
        '',
        '**Step 1**',
        '',
        `${box('api')} ${link('api', 'deploy.yml')}: run \`deploy.yml\` with \`environment: uat\``,
        '',
        '**Step 2 (parallel)**',
        '',
        `${box('web')} ${link('web', 'release.yml')}: run \`release.yml\` with \`environment: uat\`, \`target: web-uat\``,
        `${box('worker')} ${link('worker', 'deploy.yml')}: run \`deploy.yml\``,
        '',
      ].join('\n'),
    );
  });

  it('Unchanged repo', () => {
    const content = uat(config, manifest('worker'));

    expect(content).toContain('\n- worker: No changes, skipped\n');
    expect(content.match(/- \[ \]/g)).toHaveLength(2);
  });

  it('Repo without a deploy workflow', () => {
    const content = uat(withDeploy('web', undefined));

    expect(content).toContain(`\n${box('web')} web: no deploy workflow configured\n`);
  });

  it('builds a section per environment, each with its own inputs', () => {
    const view = buildDeployView(config, manifest());

    expect(view.environments.map(({ name }) => name)).toEqual(['uat', 'prod']);
    expect(view.environments[1]!.steps[1]!.repos[0]!.inputs).toEqual([
      { name: 'environment', value: 'prod' },
      { name: 'target', value: 'web-prod' },
    ]);
  });

  it('Prod locked during uat', () => {
    const body = renderIssueBody('deploy', buildDeployView(config, manifest()));

    expect(readSection(body, 'deploy:prod')).toBe(
      '### prod\n\n_Unlocks when the uat gates pass._\n',
    );
    expect(readSection(body, 'deploy:uat')).toContain('- [ ]');
  });

  it('locks nothing once the release is in the last environment', () => {
    const view = buildDeployView(config, { ...manifest(), env: 'prod' });

    expect(view.environments.map(({ locked }) => locked)).toEqual([false, false]);
  });

  it('gives each box the manifest SHA as its fact, so that a new one unticks it', () => {
    const [first] = buildDeployView(config, manifest()).environments[0]!.steps[0]!.repos;

    expect(first).toMatchObject({ id: 'deploy:uat:api', fact: sha });
  });

  it('treats a repo missing from the manifest as changed', () => {
    const content = uat(config, { ...manifest(), repos: {} });

    expect(content.match(/- \[ \]/g)).toHaveLength(3);
  });

  const note = (value: string) =>
    withDeploy('api', { workflow: 'deploy.yml', inputs: { note: value } });
  const apiLine = (span: string) =>
    `${link('api', 'deploy.yml')}: run \`deploy.yml\` with ${span}\n`;

  it('shows an input value with an @ as it is', () => {
    expect(uat(note('@acme/web'))).toContain(apiLine('`note: @acme/web`'));
  });

  it.each([
    ['inside', 'a `b` c', '``note: a `b` c``'],
    ['at the end', 'run `x`', '`` note: run `x` ``'],
    ['in a longer run', 'a ``` b ` c', '````note: a ``` b ` c````'],
  ])('fences an input value with a backtick %s', (_name, value, span) => {
    expect(uat(note(value))).toContain(apiLine(span));
  });

  it('keeps the section markers intact when an input value holds one', () => {
    const marker = '<!-- mishka:end deploy:uat -->';
    // With a line break, the marker would otherwise get a line of its own.
    const view = buildDeployView(note(`x\r\n${marker}\ny`), manifest());

    const body = renderIssueBody('deploy', view);

    expect(parseSections(body).map(({ id }) => id)).toEqual(['deploy:uat', 'deploy:prod']);
    const [first] = renderSections('deploy', view);
    expect(first!.content).toContain(apiLine(`\`note: x ${marker} y\``));
    expect(readSection(body, 'deploy:uat')).toBe(first!.content);
    expect(writeSection(body, 'deploy:uat', first!.content, { order: [] })).toBe(body);
  });
});

describe('deploy checklist with recorded runs', () => {
  const rendered = (
    states: Parameters<typeof buildDeployView>[2],
    release: Manifest = manifest(),
  ) =>
    renderSections('deploy', buildDeployView(config, release, states)).find(
      ({ id }) => id === 'deploy:uat',
    )!.content;
  const warning = 'Deployed `abc9990`, not the manifest SHA';

  it('ticks an item Mishka saw deployed, and no other', () => {
    const content = rendered(new Map([['deploy:uat:api', { ticked: true }]]));

    expect(content).toContain(`\n${box('api').replace('[ ]', '[x]')} ${link('api', 'deploy.yml')}`);
    expect(content.match(/- \[x\]/g)).toHaveLength(1);
    expect(content.match(/- \[ \]/g)).toHaveLength(2);
  });

  it('shows a warning after the item text', () => {
    const content = rendered(new Map([['deploy:uat:worker', { warning }]]));

    expect(content).toContain(
      `${link('worker', 'deploy.yml')}: run \`deploy.yml\` — **Warning:** ${warning}\n`,
    );
    expect(content.match(/Warning/g)).toHaveLength(1);
  });

  it('shows a warning on an unchanged repo too', () => {
    const content = rendered(new Map([['deploy:uat:worker', { warning }]]), manifest('worker'));

    expect(content).toContain(`\n- worker: No changes, skipped — **Warning:** ${warning}\n`);
  });

  it('keeps a tick of a person when Mishka has seen no deploy', () => {
    const old = rendered(new Map()).replace('- [ ]', '- [x]');

    const { content } = mergeCheckboxState(old, rendered(new Map()));

    expect(content).toBe(old);
  });

  it('escapes what a warning holds', () => {
    const content = rendered(new Map([['deploy:uat:api', { warning: '<!-- @acme' }]]));

    expect(content).toContain('**Warning:** \\<\\!-- @&#8205;acme');
  });
});
