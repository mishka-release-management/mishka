import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { describe, expect, it } from 'vitest';
import { appManifest, appManifestYaml } from '../../src/index.js';

const committed = () =>
  readFileSync(new URL('../../../../app-manifest.yml', import.meta.url), 'utf8');

describe('App manifest', () => {
  it('Permissions match the spec', () => {
    const manifest = parse(committed()) as ReturnType<typeof appManifest>;

    // Written out from the MVP spec, not from the constants under test.
    expect(manifest.default_permissions).toStrictEqual({
      metadata: 'read',
      contents: 'write',
      pull_requests: 'read',
      issues: 'write',
      actions: 'read',
      deployments: 'write',
      members: 'read',
    });
    expect([...manifest.default_events].sort()).toStrictEqual([
      'deployment_protection_rule',
      'issue_comment',
      'issues',
      'push',
      'workflow_run',
    ]);
    expect(manifest.public).toBe(false);
  });

  it('Manifest file is generated (run "pnpm schemas")', () => {
    expect(committed()).toBe(appManifestYaml());
    const file = parse(committed()) as ReturnType<typeof appManifest>;
    expect(file).toStrictEqual(
      appManifest({
        name: file.name,
        url: file.url,
        webhookUrl: file.hook_attributes.url,
        redirectUrl: file.redirect_url,
      }),
    );
  });
});
