/**
 * Keeps people's ticks across re-renders. A tick belongs to an item ID and the fingerprint of
 * the fact the item stands for; when the fact changes or the item goes, the audit trail says so.
 */
import { AuditEventV1, type AuditEvent } from '../state/events.js';
import { ID, readSection, writeSection } from './sections.js';

export interface ChecklistItem {
  id: string;
  checked: boolean;
  fingerprint: string;
  /** What a reader sees after the box. */
  text: string;
}

/**
 * Mishka's own line format, and only at the start of a line: a value can hold marker text, in a
 * code span for one, but it cannot start a line. `[^]` also takes the U+2028 that `.` would not.
 */
const ITEM = new RegExp(
  `^(\\s*[-*+] \\[)([ xX])(\\] <!-- mishka:item (${ID}) ([0-9a-f]{12}) -->)([^]*)$`,
);

const LINE_BREAK = /(\r\n|\r|\n)/;

function parseItem(line: string): ChecklistItem | undefined {
  const match = ITEM.exec(line);
  if (!match) return undefined;
  const [, , mark, , id, fingerprint, text] = match;
  return { id: id!, checked: mark !== ' ', fingerprint: fingerprint!, text: text!.trim() };
}

/** The checkbox items in a section's content, by ID. */
export function readItems(content: string): Map<string, ChecklistItem> {
  const items = new Map<string, ChecklistItem>();
  for (const line of content.split(LINE_BREAK)) {
    const item = parseItem(line);
    // Of two lines with one ID, the ticked one counts, so that no tick goes unnoticed.
    if (item && !items.get(item.id)?.checked) items.set(item.id, item);
  }
  return items;
}

/**
 * `newContent` with the ticks of `oldContent` restored where the fact is unchanged. `reset` and
 * `removed` are the ticked items, as they were, whose tick could not be kept.
 */
export function mergeCheckboxState(
  oldContent: string,
  newContent: string,
): { content: string; reset: ChecklistItem[]; removed: ChecklistItem[] } {
  const ticked = new Map([...readItems(oldContent)].filter(([, item]) => item.checked));
  const fresh = readItems(newContent);

  // Line breaks are kept as parts of their own, which are not items.
  const content = newContent
    .split(LINE_BREAK)
    .map((line) => {
      const item = parseItem(line);
      if (!item || ticked.get(item.id)?.fingerprint !== item.fingerprint) return line;
      return line.replace(ITEM, '$1x$3$6');
    })
    .join('');

  const reset: ChecklistItem[] = [];
  const removed: ChecklistItem[] = [];
  for (const item of ticked.values()) {
    const next = fresh.get(item.id);
    if (!next) removed.push(item);
    else if (next.fingerprint !== item.fingerprint) reset.push(item);
  }
  return { content, reset, removed };
}

const MAX_TEXT = 200;

/**
 * Item text short enough for an audit event. It never ends inside a code span: the backtick
 * left open would turn what the span held, such as an `@name`, back into markdown.
 */
function excerpt({ id, text }: ChecklistItem): string {
  const characters = [...text];
  if (characters.length <= MAX_TEXT) return text || id;

  const cut = characters
    .slice(0, MAX_TEXT - 1)
    .join('')
    // Half of an escape or of an entity would show as it is.
    .replace(/&#?[0-9a-z]*$|(?<!\\)(?:\\\\)*\\$/, '');
  let open: RegExpExecArray | undefined;
  // Outside a code span, a backslashed backtick opens none.
  for (const run of cut.matchAll(/\\[^]|`+/g)) {
    if (!open) {
      if (run[0].startsWith('`')) open = run;
    } else if (run[0].replace(/^\\/, '').length === open[0].length) open = undefined;
  }
  return `${cut.slice(0, open?.index).trimEnd()}…`;
}

const changed = (items: ChecklistItem[]) =>
  items.map((item) => ({ item: item.id, text: excerpt(item) }));

/**
 * Rewrites one section, keeping people's ticks. Returns the `checklist.changed` event to post
 * when a tick was lost. A section the body does not have yet is written as rendered.
 */
export function rerenderSection(
  body: string,
  id: string,
  newContent: string,
  { order, at, actor }: { order: readonly string[]; at: string; actor?: string },
): { body: string; event?: AuditEvent } {
  const oldContent = readSection(body, id);
  const { content, reset, removed } = mergeCheckboxState(oldContent ?? '', newContent);
  const written = writeSection(body, id, content, { order });
  if (!reset.length && !removed.length) return { body: written };

  // Parsed here, so that no body is returned with an event that could not be posted.
  const event = AuditEventV1.parse({
    v: 1,
    type: 'checklist.changed',
    section: id,
    reset: changed(reset),
    removed: changed(removed),
    at,
    ...(actor !== undefined && { actor }),
  });
  return { body: written, event };
}
