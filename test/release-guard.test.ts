import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { checkRelease, imageTags, readPreState } from '../scripts/release-guard.js';

const root = new URL('../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');
const manifest = (name: string) =>
  JSON.parse(read(`packages/${name}/package.json`)) as Record<string, unknown>;

const PRE = { mode: 'pre', tag: 'next' };
const EXIT = { mode: 'exit', tag: 'next' };

describe('Publish to next from develop', () => {
  it('lets develop version and publish in pre mode with the tag "next"', () => {
    expect(checkRelease({ branch: 'develop', pre: PRE, mode: 'version' })).toEqual({
      ok: true,
      channel: 'next',
    });
    expect(checkRelease({ branch: 'develop', pre: PRE, mode: 'publish' })).toEqual({
      ok: true,
      channel: 'next',
    });
  });

  it('tags the App image "next" and the version', () => {
    expect(imageTags('develop', '0.1.0-next.0')).toEqual(['next', '0.1.0-next.0']);
  });

  it('keeps develop in pre mode with the tag "next"', () => {
    expect(JSON.parse(read('.changeset/pre.json'))).toMatchObject(PRE);
  });

  it('runs the release workflow on develop and main with OIDC and no npm token', () => {
    const workflow = read('.github/workflows/release.yml');
    expect(workflow).toMatch(/branches: \[main, develop\]/);
    expect(workflow).toMatch(/id-token: write/);
    expect(workflow).toMatch(/packages: write/);
    expect(workflow).not.toMatch(/NPM_TOKEN|NODE_AUTH_TOKEN|registry-url/);
    expect(workflow).toMatch(/node scripts\/release-guard\.ts check/);
  });
});

describe('Publish to latest from main', () => {
  it('lets main version and publish outside pre mode', () => {
    expect(checkRelease({ branch: 'main', pre: null, mode: 'version' })).toEqual({
      ok: true,
      channel: 'latest',
    });
    expect(checkRelease({ branch: 'main', pre: null, mode: 'publish' })).toEqual({
      ok: true,
      channel: 'latest',
    });
  });

  it('tags the App image "latest" and the version', () => {
    expect(imageTags('main', '0.1.0')).toEqual(['latest', '0.1.0']);
  });

  it('refuses image tags for other branches and non-versions', () => {
    expect(() => imageTags('feature/x', '0.1.0')).toThrow(/branch/);
    expect(() => imageTags('main', 'latest; rm -rf /')).toThrow(/Not a version/);
  });
});

describe('Main refuses to publish in pre mode', () => {
  it.each(['version', 'publish', 'none'] as const)(
    'fails on main in pre mode (%s) and says to run "changeset pre exit"',
    (mode) => {
      const result = checkRelease({ branch: 'main', pre: PRE, mode });
      expect(result.ok).toBe(false);
      expect(!result.ok && result.reason).toMatch(/changeset pre exit/);
    },
  );

  it('fails on main when pre.json exists and the workflow would publish', () => {
    const result = checkRelease({ branch: 'main', pre: EXIT, mode: 'publish' });
    expect(result.ok).toBe(false);
    expect(!result.ok && result.reason).toMatch(/changeset pre exit/);
  });
});

describe('Develop refuses to publish outside pre mode', () => {
  it.each([
    ['no pre.json', null],
    ['exit mode', EXIT],
    ['another tag', { mode: 'pre', tag: 'beta' }],
  ])('fails on develop with %s and says to run "changeset pre enter next"', (_, pre) => {
    for (const mode of ['version', 'publish', 'none'] as const) {
      const result = checkRelease({ branch: 'develop', pre, mode });
      expect(result.ok).toBe(false);
      expect(!result.ok && result.reason).toMatch(/changeset pre enter next/);
    }
  });

  it('refuses any other branch', () => {
    expect(checkRelease({ branch: 'feature/64', pre: PRE, mode: 'publish' }).ok).toBe(false);
  });
});

describe('Promote develop to main', () => {
  it('lets main version in exit mode, so the version PR removes pre.json', () => {
    expect(checkRelease({ branch: 'main', pre: EXIT, mode: 'version' })).toEqual({
      ok: true,
      channel: 'latest',
    });
  });

  it('reads pre.json, and null when it does not exist', () => {
    const dir = mkdtempSync(join(tmpdir(), 'release-guard-'));
    expect(readPreState(join(dir, 'pre.json'))).toBeNull();
    writeFileSync(join(dir, 'pre.json'), JSON.stringify(EXIT));
    expect(readPreState(join(dir, 'pre.json'))).toEqual(EXIT);
  });
});

describe('Publishing waits for the maintainer', () => {
  it('runs the publish job in "npm" and the image job in "ghcr"', () => {
    const workflow = read('.github/workflows/release.yml');
    const job = (name: string) => workflow.split(`\n  ${name}:\n`)[1]?.split(/\n {2}\w/)[0] ?? '';
    expect(job('publish')).toMatch(/\n {4}environment: npm\b/);
    expect(job('image')).toMatch(/\n {4}environment: ghcr\b/);
    expect(job('publish')).toMatch(/id-token: write/);
    expect(job('version')).not.toMatch(/id-token|packages: write/);
    expect(job('select')).not.toMatch(/permissions:/);
  });

  it('stages npm versions, so they wait for approval on npm', () => {
    expect(JSON.parse(read('.changeset/config.json'))).toMatchObject({ stagedPublishing: true });
  });

  it('makes the maintainer the image reviewer, and allows only develop and main for both', () => {
    const script = read('scripts/setup-release-environments.sh');
    expect(script).toMatch(/reviewer=\$\{2:-BlaiseMoses01\}/);
    expect(script).toMatch(/for env in npm ghcr; do/);
    expect(script).toMatch(/if \[\[ \$env == ghcr \]\]; then\n {4}reviewers=.*\$reviewer_id/);
    expect(script).toMatch(/"prevent_self_review": false/);
    expect(script).toMatch(/"custom_branch_policies": true/);
    expect(script).toMatch(/for branch in develop main; do/);
  });
});

describe('Install the CLI from either channel', () => {
  it('publishes the CLI as @mishka-release/cli with the "mishka" command', () => {
    const cli = manifest('cli');
    expect(cli.name).toBe('@mishka-release/cli');
    expect(cli.bin).toEqual({ mishka: './dist/main.js' });
  });

  it.each(['core', 'cli', 'app'])(
    '@mishka-release/%s is public, with provenance and this repository',
    (name) => {
      const pkg = manifest(name);
      expect(pkg.name).toBe(`@mishka-release/${name}`);
      expect(pkg.private).toBeUndefined();
      expect(pkg.publishConfig).toEqual({ access: 'public', provenance: true });
      expect(pkg.repository).toEqual({
        type: 'git',
        url: 'git+https://github.com/mishka-release-management/mishka.git',
        directory: `packages/${name}`,
      });
    },
  );
});
