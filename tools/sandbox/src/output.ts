/** What the command prints. Results go to stdout, failures and diagnostics to stderr. */
export interface Output {
  ok(line: string): void;
  note(line: string): void;
  fail(line: string): void;
}

export function createOutput({
  stdout,
  stderr,
}: {
  stdout: { write(text: string): unknown };
  stderr: { write(text: string): unknown };
} = process): Output {
  return {
    ok: (line) => void stdout.write(`✓ ${line}\n`),
    note: (line) => void stdout.write(`${line}\n`),
    fail: (line) => void stderr.write(`${line}\n`),
  };
}

/** Terminal control characters and the marks that reorder text. */
const UNPRINTABLE = /(?![\t\n])[\p{Cc}\p{Bidi_Control}]/gu;

/** Makes text that others wrote safe to print: it cannot move the cursor or reorder text. */
export const printable = (text: string) => text.replace(UNPRINTABLE, '');

/** As `printable`, for a value that must also not start a line of its own. */
export const printableLine = (text: string) => printable(text.replace(/[\t\r\n]+/g, ' '));

/** JSON with the same characters escaped, so that the value it holds is unchanged. */
export const printableJson = (value: unknown) =>
  JSON.stringify(value, null, 2).replace(
    UNPRINTABLE,
    (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`,
  );
