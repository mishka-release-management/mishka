import { describe, expect, it } from 'vitest';
import {
  ManifestCorruptError,
  parseManifest,
  serializeManifest,
  writeManifest,
  type Manifest,
} from '../../src/index.js';

const issue = { repo: 'acme/meta', number: 12 };
const sha = (digit: string) => digit.repeat(40);

const manifest: Manifest = {
  v: 1,
  rev: 2,
  env: 'uat',
  repos: {
    web: { sha: sha('a'), status: 'unchanged' },
    api: { sha: sha('b'), status: 'changed' },
    worker: { sha: sha('c'), status: 'changed' },
  },
};

function failure(body: string): ManifestCorruptError {
  try {
    parseManifest(body, issue);
  } catch (error) {
    if (error instanceof ManifestCorruptError) return error;
    throw error;
  }
  throw new Error('Expected parsing to fail');
}

describe('manifest', () => {
  it('Round trip', () => {
    const body = `## Release 1.2.0\n\n${serializeManifest(manifest)}\n`;

    const parsed = parseManifest(body, issue);

    expect(parsed).toEqual(manifest);
    expect(Object.keys(parsed!.repos)).toEqual(['web', 'api', 'worker']);
    // A rewrite with no changes produces the same text.
    expect(writeManifest(body, parsed!, issue)).toBe(body);
  });

  it('writes the block the MVP spec shows, whatever order the keys arrive in', () => {
    const shuffled: Manifest = {
      repos: { api: { status: 'changed', sha: sha('b') } },
      env: 'uat',
      rev: 2,
      v: 1,
    };

    expect(serializeManifest(shuffled)).toBe(
      `<!-- mishka:manifest {"v":1,"rev":2,"env":"uat","repos":{"api":{"sha":"${sha('b')}","status":"changed"}}} -->`,
    );
  });

  it('Size limit', () => {
    const repos: Manifest['repos'] = Object.fromEntries(
      Array.from({ length: 50 }, (_, i) => [
        `customer-service-${i}`,
        { sha: sha('d'), status: 'unchanged' },
      ]),
    );

    expect(serializeManifest({ ...manifest, repos }).length).toBeLessThan(8000);
  });

  it('Corrupt block', () => {
    const error = failure('<!-- mishka:manifest {"v":1,"rev": -->\n');

    expect(error.message).toBe('manifest corrupt in acme/meta#12: the block is not valid JSON');
    expect(error.issue).toEqual(issue);
  });

  it('rejects a block that fails the schema', () => {
    const block = serializeManifest(manifest).replace(sha('a'), 'abc123');

    expect(failure(block).message).toBe(
      'manifest corrupt in acme/meta#12: Must be a full 40-character SHA (at repos.web.sha)',
    );
    expect(failure('<!-- mishka:manifest {"v":2} -->').message).toContain(
      'manifest corrupt in acme/meta#12: ',
    );
  });

  it('Duplicate block', () => {
    const block = serializeManifest(manifest);
    const body = `${block}\ntext\n${block}\n`;
    const message = 'manifest corrupt in acme/meta#12: found 2 manifest blocks';

    expect(failure(body).message).toBe(message);
    expect(() => writeManifest(body, manifest, issue)).toThrow(message);
  });

  it('Unclosed block', () => {
    const block = serializeManifest(manifest);
    const unclosed = block.replace(' -->', '');
    const message = 'manifest corrupt in acme/meta#12: the block is not closed';
    const bodies = [
      `## Release\n\n${unclosed}\n`,
      // Split over two lines by a hand edit.
      block.replace('"repos"', '\n"repos"'),
      // Left behind next to a complete block, on its own line or on the same one.
      `${block}\n${unclosed}\n`,
      `${unclosed} ${block}`,
    ];

    for (const body of bodies) {
      expect(failure(body).message).toBe(message);
      expect(() => writeManifest(body, manifest, issue)).toThrow(message);
    }
  });

  it('refuses to overwrite a block it cannot read', () => {
    // Such as one written by a later format version.
    const body = '<!-- mishka:manifest {"v":2} -->';

    expect(() => writeManifest(body, manifest, issue)).toThrow(ManifestCorruptError);
  });

  it('keeps free text that would close the comment inside the block', () => {
    const hostile: Manifest = {
      ...manifest,
      env: '<!-- uat --> $&',
      repos: { 'api --> <b>': { sha: sha('a'), status: 'changed' } },
    };

    const block = serializeManifest(hostile);

    expect(block.indexOf('-->')).toBe(block.length - 3);
    expect(block.lastIndexOf('<!--')).toBe(0);
    expect(parseManifest(block, issue)).toEqual(hostile);
    expect(writeManifest(serializeManifest(manifest), hostile, issue)).toBe(block);
  });

  it('refuses to write an invalid manifest', () => {
    expect(() => serializeManifest({ ...manifest, rev: 0 })).toThrow();
  });

  it('Replace an existing block', () => {
    const above = '## Release 1.2.0\r\n\r\nNotes with `$&` in them.  \r\n\r\n';
    const below =
      '\r\n\r\n<!-- mishka:begin checklist -->\n- [ ] api\n<!-- mishka:end checklist -->';
    const next: Manifest = { ...manifest, rev: 3 };

    const body = writeManifest(`${above}${serializeManifest(manifest)}${below}`, next, issue);

    expect(body).toBe(`${above}${serializeManifest(next)}${below}`);
    expect(parseManifest(body, issue)).toEqual(next);
  });

  it('Body without a manifest', () => {
    const body = '## Release 1.2.0\n\n<!-- mishka:begin checklist -->\n';

    expect(parseManifest(body, issue)).toBeNull();
    expect(writeManifest(body, manifest, issue)).toBe(`${serializeManifest(manifest)}\n\n${body}`);
  });
});
