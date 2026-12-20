import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ConfigError, parseCentralConfig, parseRepoConfig } from '../../src/index.js';

const fixture = (name: string) =>
  readFileSync(new URL(`../fixtures/config/${name}`, import.meta.url), 'utf8');

function failure(parse: () => unknown): ConfigError {
  try {
    parse();
  } catch (error) {
    if (error instanceof ConfigError) return error;
    throw error;
  }
  throw new Error('Expected parsing to fail');
}

const central = (name: string) => failure(() => parseCentralConfig(fixture(name)));
const repo = (name: string) => failure(() => parseRepoConfig(fixture(name)));

describe('config', () => {
  it('Valid central config', () => {
    const config = parseCentralConfig(fixture('mishka.yml'));
    expect(config.repos.map((r) => r.name)).toEqual(['api', 'web', 'worker']);
    expect(config.release).toMatchObject({ id: 'rel/{version}', rc_tags: false });

    // The same defaults apply when the keys, or the whole block, are left out.
    const minimal = parseCentralConfig(fixture('parallel-group.yml'));
    expect(minimal.release).toEqual({ id: 'rel/{version}', rc_tags: false });
  });

  it('Valid repo config', () => {
    const config = parseRepoConfig(fixture('.mishka.yml'));
    expect(config.hooks).toEqual({
      migrations: ['db/migrations/**'],
      env_schema: '.env.example',
    });
  });

  it('Unsupported version', () => {
    expect(central('unsupported-version.yml').message).toContain(
      'Unsupported config version 2; this Mishka supports version 1',
    );
  });

  it('Missing version', () => {
    expect(repo('missing-version.yml').message).toBe(
      'Missing required key "version" (in .mishka.yml)',
    );
  });

  it('Unknown top-level key', () => {
    expect(central('unknown-top-level-key.yml').issues).toEqual([
      { path: '', message: 'Unknown key "enviroments"' },
    ]);
  });

  it('Unknown nested key', () => {
    expect(repo('unknown-nested-key.yml').message).toBe(
      'Unknown key "migratons" (at hooks in .mishka.yml)',
    );
  });

  it('Parallel deploy group', () => {
    const { deploy_order } = parseCentralConfig(fixture('parallel-group.yml'));
    expect(deploy_order).toEqual(['api', ['web', 'worker']]);
  });

  it('Unknown repo in deploy order', () => {
    expect(central('unknown-deploy-repo.yml').issues).toEqual([
      { path: 'deploy_order', message: '"billing" is not listed in repos' },
    ]);
  });

  it('Unknown gate type', () => {
    expect(central('unknown-gate-type.yml').message).toContain(
      'Gate type must be "signoff" or "command"',
    );
  });

  it('Duplicate repo name', () => {
    expect(central('duplicate-repo.yml').issues).toEqual([
      { path: 'repos[1].name', message: 'Duplicate name "api"' },
    ]);
  });

  it('Duplicate gate IDs', () => {
    expect(central('duplicate-gate-ids.yml').issues).toEqual([
      {
        path: 'environments[1].gates[1]',
        message: 'duplicate gate id "signoff"; give one of them an explicit id',
      },
    ]);
  });

  const NOT_ALLOWED = 'use only letters, digits, ".", "_" and "-"';

  /** The MVP example with one piece of text replaced everywhere. */
  const renamed = (from: string, to: string) => {
    const text = fixture('mishka.yml');
    expect(text).toContain(from);
    return text.replaceAll(from, to);
  };

  it('Name with a space', () => {
    const error = failure(() => parseCentralConfig(renamed('- name: api\n', '- name: my api\n')));
    expect(error.issues).toContainEqual({ path: 'repos[0].name', message: NOT_ALLOWED });
  });

  it('Valid names still pass', () => {
    const example = parseCentralConfig(fixture('mishka.yml'));
    expect(example.environments.map((e) => e.name)).toEqual(['uat', 'prod']);

    // Every kind of allowed character.
    const { environments } = parseCentralConfig(renamed('name: uat', 'name: UAT_2.eu-west'));
    expect(environments[0]?.name).toBe('UAT_2.eu-west');
  });

  it('Environment name with a colon', () => {
    const error = failure(() => parseCentralConfig(renamed('name: uat', 'name: prod:eu')));
    expect(error.issues).toEqual([{ path: 'environments[0].name', message: NOT_ALLOWED }]);
  });

  it('reports one problem for a gate or precheck ID that cannot be used', () => {
    const config = (id: string) => `
version: 1
environments:
  - name: prod
    gates: [{ type: signoff, id: '${id}', approvers: ['@octocat'] }]
repos: [{ name: api, repo: acme/api, source: develop, target: main }]
deploy_order: [api]
prechecks: [{ id: '${id}', type: command, run: check, label: Check }]
`;
    for (const [id, message] of [
      ['cr approved', NOT_ALLOWED],
      ['CR_approved', 'Must be kebab-case'],
    ] as const) {
      expect(failure(() => parseCentralConfig(config(id))).issues).toEqual([
        { path: 'environments[0].gates[0].id', message },
        { path: 'prechecks[0].id', message },
      ]);
    }
  });

  it('reports a missing key by name', () => {
    expect(failure(() => parseCentralConfig('version: 1')).message).toContain(
      'Missing required key "repos"',
    );
  });

  it('reports YAML that cannot be read, and documents that are not a map', () => {
    expect(failure(() => parseCentralConfig('a: [')).message).toContain('Invalid YAML');
    expect(failure(() => parseRepoConfig('')).message).toContain('Expected a map of keys');
  });
});
