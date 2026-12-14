/**
 * Mishka's section markers. Mishka owns only what lies between `<!-- mishka:begin <id> -->` and
 * `<!-- mishka:end <id> -->`, each on a line of its own; everything else is left byte for byte.
 */

const PART = '[A-Za-z0-9._-]+';

/** One `:`-separated part of an ID. A config name that becomes one must match it. */
export const idPart = new RegExp(`^${PART}$`);

/** What is wrong with a name that does not match `idPart`. */
export const idPartMessage = 'use only letters, digits, ".", "_" and "-"';

/** The grammar of section IDs, and of checkbox item IDs. */
export const ID = `${PART}(?::${PART})*`;
const SECTION_ID = new RegExp(`^${ID}$`);
const MARKER = new RegExp(`^ *<!-- mishka:(begin|end) (${ID}) --> *$`);
/**
 * A line that starts like a marker, closed or not. One that fails `MARKER` was damaged by an
 * edit; an unclosed pair read as human text would let a write add a second copy.
 */
const LOOSE_MARKER = /^\s*<!--\s*mishka\s*:\s*(?:begin|end)\b\s*(.*?)\s*(?:-->|$)/i;

export interface Section {
  id: string;
  /** From after the begin line's line ending up to the start of the end line. */
  content: string;
  /** Offset of the start of the begin line. */
  start: number;
  contentStart: number;
  contentEnd: number;
  /** Offset just past the end line, before its line ending. */
  end: number;
}

/** A begin or end marker is missing or misplaced, so nothing can safely be written. */
export class DamagedSectionError extends Error {
  override name = 'DamagedSectionError';
  /** The first damaged section. */
  readonly id: string;

  constructor(id: string, reason: string) {
    super(`Damaged section "${id}": ${reason}`);
    this.id = id;
  }
}

interface Marker {
  kind: 'begin' | 'end' | 'malformed';
  id: string;
  lineStart: number;
  lineEnd: number;
  nextLine: number;
}

function* markers(body: string): Generator<Marker> {
  let lineStart = 0;
  while (lineStart < body.length) {
    const newline = body.indexOf('\n', lineStart);
    const nextLine = newline === -1 ? body.length : newline + 1;
    const line = body.slice(lineStart, newline === -1 ? body.length : newline).replace(/\r$/, '');
    const position = { lineStart, lineEnd: lineStart + line.length, nextLine };
    const [, kind, id] = MARKER.exec(line) ?? [];
    if (kind && id) {
      yield { kind: kind as 'begin' | 'end', id, ...position };
    } else {
      const loose = LOOSE_MARKER.exec(line);
      if (loose) yield { kind: 'malformed', id: loose[1] ?? '', ...position };
    }
    lineStart = nextLine;
  }
}

/** Every section in the body, in body order. Throws `DamagedSectionError` for any damage. */
export function parseSections(body: string): Section[] {
  const sections: Section[] = [];
  const seen = new Set<string>();
  let open: Marker | undefined;

  for (const marker of markers(body)) {
    if (marker.kind === 'malformed') {
      throw new DamagedSectionError(marker.id, 'its marker line is malformed');
    }
    if (marker.kind === 'begin') {
      if (open) {
        throw new DamagedSectionError(
          open.id,
          `section "${marker.id}" begins before its end marker`,
        );
      }
      if (seen.has(marker.id)) {
        throw new DamagedSectionError(marker.id, 'it appears more than once');
      }
      seen.add(marker.id);
      open = marker;
    } else {
      if (!open) throw new DamagedSectionError(marker.id, 'end marker without a begin marker');
      if (open.id !== marker.id) {
        throw new DamagedSectionError(open.id, `section "${marker.id}" ends before its end marker`);
      }
      sections.push({
        id: open.id,
        content: body.slice(open.nextLine, marker.lineStart),
        start: open.lineStart,
        contentStart: open.nextLine,
        contentEnd: marker.lineStart,
        end: marker.lineEnd,
      });
      open = undefined;
    }
  }

  if (open) throw new DamagedSectionError(open.id, 'begin marker without an end marker');
  return sections;
}

/** The content of one section, or `null` if the body doesn't have it. */
export function readSection(body: string, id: string): string | null {
  return parseSections(body).find((section) => section.id === id)?.content ?? null;
}

/** Line breaks in the body's style, ending with one unless the content is empty. */
function toLines(content: string, eol: string): string {
  const lines = content.replace(/\r\n?|\n/g, eol);
  return lines === '' || lines.endsWith(eol) ? lines : lines + eol;
}

/** What goes between the body and an appended section, to leave one blank line. */
function blankLineAfter(body: string, eol: string): string {
  if (body === '' || /\n[ \t]*\r?\n$/.test(body)) return '';
  return body.endsWith('\n') ? eol : eol + eol;
}

/**
 * Returns the body with one section's content replaced. A missing section is inserted at its
 * place in `order`, the section IDs in template order. Nothing outside the section changes.
 */
export function writeSection(
  body: string,
  id: string,
  content: string,
  { order }: { order: readonly string[] },
): string {
  if (!SECTION_ID.test(id)) throw new Error(`Invalid section ID "${id}"`);

  const eol = /\r?\n/.exec(body)?.[0] ?? '\n';
  const lines = toLines(content, eol);
  // A marker line inside the content would damage the body for every later write.
  if (!markers(lines).next().done) {
    throw new Error(`Content for section "${id}" must not contain a section marker line`);
  }

  const sections = new Map(parseSections(body).map((section) => [section.id, section]));
  const existing = sections.get(id);
  if (existing) {
    return body.slice(0, existing.contentStart) + lines + body.slice(existing.contentEnd);
  }

  const block = `<!-- mishka:begin ${id} -->${eol}${lines}<!-- mishka:end ${id} -->`;
  const position = order.indexOf(id);
  if (position !== -1) {
    const find = (ids: readonly string[]) => ids.map((other) => sections.get(other)).find(Boolean);

    const before = find(order.slice(0, position).reverse());
    if (before) return body.slice(0, before.end) + eol + block + body.slice(before.end);

    const after = find(order.slice(position + 1));
    if (after) return body.slice(0, after.start) + block + eol + body.slice(after.start);
  }

  return body + blankLineAfter(body, eol) + block;
}
