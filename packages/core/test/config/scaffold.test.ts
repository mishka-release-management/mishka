import { describe, expect, it } from 'vitest';
import {
  ConfigError,
  isRepoFullName,
  parseCentralConfig,
  renderCentralConfig,
  suggestMetaRepoName,
} from '../../src/index.js';

const branches = { source: 'develop', target: 'main' };
const repos = [
  { name: 'api', repo: 'acme/api', ...branches },
  { name: 'web', repo: 'acme/web', ...branches },
];

describe('renderCentralConfig', () => {
  it('renders two repos into a version 1 config that parses', () => {
    const text = renderCentralConfig({ repos, approver: '@octocat', owner: '@octocat' });

    expect(parseCentralConfig(text)).toMatchObject({
      version: 1,
      release: { owners: ['@octocat'] },
      environments: [
        { name: 'uat', gates: [{ type: 'signoff', approvers: ['@octocat'] }] },
        { name: 'prod', gates: [{ type: 'signoff', approvers: ['@octocat'] }] },
      ],
      repos,
      deploy_order: ['api', 'web'],
    });
    expect(text).toMatch(/^# yaml-language-server: \$schema=https:\S+mishka\.schema\.json\n/);
    expect(text).not.toContain('your-handle');
  });

  it('shows a commented precheck example that parses once uncommented', () => {
    const text = renderCentralConfig({ repos, approver: '@octocat', owner: '@octocat' });

    expect(parseCentralConfig(text)).not.toHaveProperty('prechecks');
    const uncommented = text.slice(text.indexOf('# prechecks:')).replace(/^# /gm, '');
    expect(
      parseCentralConfig(text.slice(0, text.indexOf('# Command prechecks')) + uncommented),
    ).toMatchObject({ prechecks: [{ id: 'feature-flags', repos: ['api'] }] });
  });

  it('marks the approver to replace when none is known', () => {
    const text = renderCentralConfig({ repos });

    expect(text).toContain('# Replace @your-handle');
    expect(parseCentralConfig(text).release.owners).toEqual(['@your-handle']);
    expect(parseCentralConfig(text).environments[0]?.gates?.[0]).toMatchObject({
      approvers: ['@your-handle'],
    });
  });

  it.each([
    ['a repeated name', [repos[0]!, repos[0]!]],
    ['a repo that is not owner/name', [{ name: 'api', repo: 'api', ...branches }]],
    ['no repos', []],
  ])('refuses %s', (_case, bad) => {
    expect(() => renderCentralConfig({ repos: bad })).toThrow(ConfigError);
  });

  it('knows a repo full name', () => {
    expect(isRepoFullName('acme/api')).toBe(true);
    expect(isRepoFullName('api')).toBe(false);
  });
});

describe('suggestMetaRepoName', () => {
  it('Recommends the meta repo naming convention', () => {
    expect(suggestMetaRepoName({ product: 'payments' })).toBe('payments-releases');
    expect(suggestMetaRepoName({ product: 'payments', singleTrain: true })).toBe('mishka-releases');
  });

  it('suggests a name GitHub accepts', () => {
    expect(suggestMetaRepoName({ product: ' Card Payments ' })).toBe('card-payments-releases');
  });
});
