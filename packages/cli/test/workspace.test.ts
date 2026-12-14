import { readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { CORE_PACKAGE } from '../src/index.js';

const path = (relative: string) => fileURLToPath(new URL(relative, import.meta.url));

describe('CLI depends on core through the workspace', () => {
  it('declares @mishka-release/core with the workspace protocol', () => {
    const manifest = JSON.parse(readFileSync(path('../package.json'), 'utf8')) as {
      dependencies: Record<string, string>;
    };
    expect(manifest.dependencies['@mishka-release/core']).toBe('workspace:*');
  });

  it('links @mishka-release/core to packages/core, not a registry copy', () => {
    expect(realpathSync(path('../node_modules/@mishka-release/core'))).toBe(
      realpathSync(path('../../core')),
    );
  });

  it('imports from @mishka-release/core', () => {
    expect(CORE_PACKAGE).toBe('@mishka-release/core');
  });
});
