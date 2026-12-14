import { describe, expect, it } from 'vitest';

import { escapeProse, escapeText, literal, plainText } from '../../src/render/inline.js';

/** What a reader sees of escaped text, when GitHub interprets nothing in it. */
const shown = (markdown: string) => plainText(markdown);

describe('escapeText', () => {
  it.each([
    ['a link', '[a](b)', '\\[a\\]\\(b\\)'],
    ['an image', '![a](b)', '\\!\\[a\\]\\(b\\)'],
    ['emphasis', '*a* _b_ ~~c~~', '\\*a\\* \\_b\\_ \\~\\~c\\~\\~'],
    ['code and a backslash', '`a` \\', '\\`a\\` \\\\'],
    ['math', '$b$', '&#8288;$&#8288;b&#8288;$&#8288;'],
    [
      'issue paths and advisories',
      'o/r/issues/1 pull/2 GHSA-ab CVE-2021-1 HIGH-1',
      'o/r/issues/&#8288;1 pull/&#8288;2 GHSA-&#8288;ab CVE-&#8288;2021-1 HIGH-1',
    ],
    ['HTML', '<b> <https://x>', '\\<b\\> \\<https:&#8288;//x\\>'],
    ['entities and cells', '&#35;1 a|b', '&amp;#&#8288;35;1 a&#124;b'],
    ['a mention', '@acme/web', '@&#8205;acme/web'],
    ['issue references', '#1 o/r#2 GH-3 gh-4', '#&#8288;1 o/r#&#8288;2 GH-&#8288;3 gh-&#8288;4'],
    ['bare URLs', 'http://x www.x.io', 'http:&#8288;//x www&#8288;.x.io'],
  ])('escapes %s', (_name, text, expected) => {
    expect(escapeText(text)).toBe(expected);
    expect(shown(expected)).toBe(text);
  });

  it('leaves plain text as it is', () => {
    const text = 'Fix: retry #x, v1.2 - 50% + a=b {c} "d" (';
    expect(escapeText(text)).toBe(text.replace('(', '\\('));
    expect(escapeText('Add payment retries')).toBe('Add payment retries');
  });
});

describe('escapeProse', () => {
  it('keeps a code span, and escapes what is around it', () => {
    expect(escapeProse('`A_B` added by [x](y) (2 keys) for #1')).toBe(
      '`A_B` added by \\[x\\](y) (2 keys) for #&#8288;1',
    );
    expect(escapeProse('``a`b`` _c_')).toBe('``a`b`` \\_c\\_');
  });

  it('escapes a backtick that opens no code span', () => {
    expect(escapeProse('a ` b `` _c_')).toBe('a \\` b \\`\\` \\_c\\_');
  });

  it('takes text from elsewhere as text, whatever backticks it holds', () => {
    for (const text of ['`#1`', 'a ` b', '\\`x`', '``y``\\']) {
      const escaped = escapeProse(`\`abc\` ${literal(text)}, \`def\``);
      expect(escaped).toBe(`\`abc\` ${escapeText(text)}, \`def\``);
    }
  });
});

describe('plainText', () => {
  it('decodes once, and keeps what a code span holds', () => {
    expect(plainText('**a** [b\\]](https://x) `\\_**` &amp;lt; \\*\\*')).toBe('a b] \\_** &lt; **');
  });
});
