/**
 * The escapes for markdown that holds text from GitHub or from a person. Such text shows as it
 * was written: nothing in it becomes markup, a link, a reference or a mention.
 */

/** Keeps a value on one line, and stops it from opening an HTML comment that hides the rest. */
export const inline = (value: string) => value.replace(/\s+/g, ' ').trim().replaceAll('<', '&lt;');

const ENTITIES: Record<string, string> = {
  '&': '&amp;',
  '|': '&#124;',
  // A zero-width joiner after the `@` stops GitHub from notifying anyone.
  '@': '@&#8205;',
};

/**
 * What markdown or GitHub would read as more than text. In order: punctuation that opens inline
 * markup; what has an entity; `$`, which GitHub reads as math even after a backslash; and the
 * places where a zero-width word joiner stops GitHub from linking an issue (`#12`, `GH-12`,
 * `owner/repo/issues/12`), an advisory or a bare URL.
 */
const SPECIAL =
  /([\\[\]()!`*_~<>])|([&|@])|(\$)|#(?=\d)|:(?=\/\/)|(?<![a-z0-9])(?:GH-(?=\d)|GHSA-|CVE-(?=\d))|(?:issues|pull|discussions)\/(?=\d)|www(?=\.)/gi;

const escape = (text: string, special: RegExp) =>
  text.replace(special, (match, punctuation?: string, entity?: string, dollar?: string) => {
    if (punctuation !== undefined) return `\\${punctuation}`;
    if (entity !== undefined) return ENTITIES[entity]!;
    return dollar === undefined ? `${match}&#8288;` : `&#8288;${match}&#8288;`;
  });

/** Escapes text that holds no markup of Mishka's own. */
export const escapeText = (text: string) => escape(text, SPECIAL);

/** A parenthesis opens nothing without a bracket before it, so Mishka's own stay readable. */
const PROSE_SPECIAL = new RegExp(SPECIAL.source.replace('()', ''), SPECIAL.flags);

/**
 * Text from elsewhere as part of prose that `escapeProse` renders: its backticks cannot open one
 * of the prose's code spans.
 */
export const literal = (text: string) => text.replace(/[\\`]/g, '\\$&');

/**
 * A sentence of Mishka's with text from elsewhere in it, such as a commit message. `summary`
 * holds that text raw, for the record and for comparing; `markdown`, present when it differs,
 * is what a section renders.
 */
export function worded(say: (theirs: (text: string) => string) => string) {
  const summary = say((text) => text);
  const markdown = say(literal);
  return { summary, ...(markdown !== summary && { markdown }) };
}

/**
 * Escapes a sentence that Mishka wrote, which may hold code spans, such as a precheck summary.
 * A code span is kept, as GitHub interprets nothing inside one; all else is escaped, but for
 * parentheses. `\\` and
 * a backslashed backtick stand for the character, which is how `literal` writes them.
 */
export function escapeProse(prose: string): string {
  const token = /\\([\\`])|`+/g;
  let escaped = '';
  let text = '';
  let done = 0;
  for (let match = token.exec(prose); match; match = token.exec(prose)) {
    const [found, character] = match;
    text += prose.slice(done, match.index);
    done = token.lastIndex;
    if (character !== undefined) {
      text += character;
      continue;
    }
    // A code span ends at the next run of as many backticks; without one they are only text.
    const closing = new RegExp(`(?<!\`)${found}(?!\`)`, 'g');
    closing.lastIndex = done;
    if (!closing.exec(prose)) {
      text += found;
      continue;
    }
    escaped += escape(text, PROSE_SPECIAL) + prose.slice(match.index, closing.lastIndex);
    text = '';
    done = token.lastIndex = closing.lastIndex;
  }
  return escaped + escape(text + prose.slice(done), PROSE_SPECIAL);
}

/** A URL as a markdown link destination: nothing in it can end the link early. */
export const linkDestination = (url: string) =>
  url.replace(
    /[\s()<>\\`]/g,
    (character) => `%${character.charCodeAt(0).toString(16).padStart(2, '0').toUpperCase()}`,
  );

/** An escaped character, a code span, a link with its label, bold or an entity. */
const MARKUP =
  /\\([!-/:-@[-`{-~])|(`+)([^]*?)\2|\[((?:\\[^]|[^\]\\])*)\]\([^)\s]*\)|\*\*|&(#8205|#8288|#124|amp|lt|gt);/g;

const DECODED: Record<string, string> = {
  '#8205': '',
  '#8288': '',
  '#124': '|',
  amp: '&',
  lt: '<',
  gt: '>',
};

/** Markdown as these escapes and Mishka's prose write it, reduced to the text a reader sees. */
export function plainText(markdown: string): string {
  return markdown.replace(
    MARKUP,
    (_, character?: string, _fence?: string, code?: string, label?: string, entity?: string) => {
      if (label !== undefined) return plainText(label);
      if (entity !== undefined) return DECODED[entity]!;
      return character ?? code ?? '';
    },
  );
}
