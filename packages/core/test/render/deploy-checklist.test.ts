import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import {
  buildDeployView,
  parseCentralConfig,
  renderSections,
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
        `- [ ] ${link('api', 'deploy.yml')}: run \`deploy.yml\` with \`environment: uat\``,
        '',
        '**Step 2 (parallel)**',
        '',
        `- [ ] ${link('web', 'release.yml')}: run \`release.yml\` with \`environment: uat\`, \`target: web-uat\``,
        `- [ ] ${link('worker', 'deploy.yml')}: run \`deploy.yml\``,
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

    expect(content).toContain('\n- [ ] web: no deploy workflow configured\n');
  });

  it('builds a section per environment, each with its own inputs', () => {
    const view = buildDeployView(config, manifest());

    expect(view.environments.map(({ name }) => name)).toEqual(['uat', 'prod']);
    expect(view.environments[1]!.steps[1]!.repos[0]!.inputs).toEqual([
      { name: 'environment', value: 'prod' },
      { name: 'target', value: 'web-prod' },
    ]);
  });

  it('treats a repo missing from the manifest as changed', () => {
    const content = uat(config, { ...manifest(), repos: {} });

    expect(content.match(/- \[ \]/g)).toHaveLength(3);
  });

  it('escapes input values', () => {
    const inputs = { note: '<!-- mishka:end deploy:uat -->\n@alice' };
    const content = uat(withDeploy('api', { workflow: 'deploy.yml', inputs }));

    expect(content).toContain('`note: &lt;!-- mishka:end deploy:uat --&gt; @&#8205;alice`');
  });
});
