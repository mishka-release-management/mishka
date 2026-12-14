/**
 * Asks GitHub to render what Mishka writes for titles and reasons that hold markdown, and checks
 * that none of it is interpreted. Run by hand, after `pnpm build`, with `gh` signed in:
 *
 *   node scripts/check-escape.mjs
 *
 * It uses `POST /markdown`, which renders text and creates nothing. Every string sent is made up
 * here; never add text from a real repository or a secret.
 */
import { execFileSync } from 'node:child_process';
import { log } from 'node:console';
import process from 'node:process';

import { renderEventComment, renderSections } from '../packages/core/dist/index.js';
import { escapeText, literal } from '../packages/core/src/render/inline.ts';

const CONTEXT = 'mishka-release-management/mishka';

const render = (text, context = CONTEXT) =>
  execFileSync('gh', ['api', '--method', 'POST', '/markdown', '--input', '-'], {
    input: JSON.stringify({ mode: 'gfm', context, text }),
    encoding: 'utf8',
  });

/** What the HTML holds when GitHub made markup, a link or a reference of the text. */
const INTERPRETED = [
  '<a ',
  '<img',
  '<em>',
  '<strong>',
  '<code',
  '<del>',
  '<sup',
  '<math-renderer',
  '<g-emoji',
  'user-mention',
  'issue-link',
  'commit-link',
];

const interpreted = (html) => INTERPRETED.filter((mark) => html.includes(mark));

/** The HTML of one paragraph that shows `text` and nothing else. */
const paragraph = (text) => {
  const encoded = text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  return `<p dir="auto">${encoded}</p>`;
};

/** The HTML less the joiners, which are not seen. */
const unjoined = (html) => html.replaceAll('\u200d', '').replaceAll('\u2060', '').trim();

const LINK_TITLE = 'Fix [login](https://evil.example) for #12';
const CODE_TITLE = 'Use *fast* path in `parse_v2`';
const EVERYTHING =
  '![i](https://x.io/a.png) <b>b</b> <!-- c --> __d__ ~~e~~ $f$ $$g$$ a\\b &amp; | ' +
  '<https://x.io> www.x.io a@x.io @octocat #1 GH-1 cli/cli#1 cli/cli/issues/1 ' +
  'https://github.com/cli/cli/pull/1 GHSA-c2qf-rxjj-qqgw CVE-2021-44228';

const pr = (title) => ({
  number: 7,
  title,
  author: 'ada',
  url: 'https://github.com/o/r/pull/7',
  id: 'testing:api:7',
  fact: '7',
});

/** The testing line of a pull request, less the box and the link that Mishka makes. */
const testingLine = (title) =>
  renderSections('testing', { repos: [{ name: 'api', prs: [pr(title)] }] })[0]
    .content.split('\n')
    .find((line) => line.startsWith('- [ ]'))
    .replace(/^.*?\/pull\/7\) /, '');

/** A precheck summary with a commit message in it, less Mishka's own words and code span. */
const commitLine = (message) =>
  renderSections('prechecks', {
    repos: [
      {
        name: 'api',
        items: [{ label: 'x', status: 'fail', summary: `\`abc1234\` ${literal(message)}` }],
      },
    ],
  })[0]
    .content.split('\n')
    .find((line) => line.startsWith('- **'))
    .replace(/^.*?`abc1234` /, '');

/** An event comment's prose for a reason a person typed, less Mishka's own words. */
const reasonLine = (reason) =>
  renderEventComment({
    v: 1,
    type: 'release.cancelled',
    version: '1.0.0',
    reason,
    at: '2026-01-01T00:00:00Z',
  })
    .split('\n')[1]
    .replace('Release **1.0.0** cancelled: ', '');

const cases = [
  ['Title with a link', testingLine(LINK_TITLE), `${LINK_TITLE} (by ada)`],
  ['Title with emphasis and code', testingLine(CODE_TITLE), `${CODE_TITLE} (by ada)`],
  ['Commit with emphasis and code', commitLine(CODE_TITLE), CODE_TITLE],
  ['Commit with a link', commitLine(LINK_TITLE), LINK_TITLE],
  ['Other markup in a title', testingLine(EVERYTHING), `${EVERYTHING} (by ada)`],
  ['Markdown in a reason', reasonLine(`${LINK_TITLE}.`), `${LINK_TITLE}.`],
];

let failed = 0;

log('Unescaped, to show that the check finds markup:');
for (const text of [LINK_TITLE, CODE_TITLE]) {
  const found = interpreted(render(text));
  if (!found.length) failed += 1;
  log(`  ${found.length ? 'found' : 'MISSED'} ${found.join(' ')}`);
}

log('Escaped:');
for (const [name, markdown, expected] of cases) {
  const html = render(markdown);
  const found = interpreted(html);
  // The whole answer is compared, so no other element can be hiding in it.
  const same = unjoined(html) === paragraph(expected);
  const ok = !found.length && same;
  if (!ok) failed += 1;
  log(`  ${ok ? 'ok' : 'FAIL'}  ${name}`);
  if (found.length) log(`        interpreted: ${found.join(' ')}`);
  if (!ok) log(`        got:    ${unjoined(html)}\n        wanted: ${paragraph(expected)}`);
}

/**
 * What GitHub links by its shape alone, which the escape leaves as it is. A SHA is linked only
 * in a repository that has the commit, so GitHub's public sample repository is the context.
 */
const LEFT = [
  ['commit SHA', 'see 7fd1a60b01f91b314f59955a4e4d4e80d8edf11d'],
  ['repo@SHA', 'octocat/Hello-World@7fd1a60b01f91b314f59955a4e4d4e80d8edf11d'],
  ['emoji', ':tada:'],
];

log('Left to GitHub (reported, not a failure):');
for (const [name, text] of LEFT) {
  const html = render(escapeText(text), 'octocat/Hello-World');
  const found = interpreted(html);
  log(`  ${found.length ? `linked (${found.join(' ')})` : 'plain'}  ${name}: ${text}`);
}

process.exitCode = failed ? 1 : 0;
