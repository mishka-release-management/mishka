/** What commands print. Results go to stdout, failures and diagnostics to stderr. */
export interface Output {
  ok(line: string): void;
  note(line: string): void;
  fail(line: string): void;
}

export interface Streams {
  stdout: { write(text: string): unknown };
  stderr: { write(text: string): unknown };
}

export function createOutput({ stdout, stderr }: Streams = process): Output {
  return {
    ok: (line) => void stdout.write(`✓ ${line}\n`),
    note: (line) => void stdout.write(`${line}\n`),
    fail: (line) => void stderr.write(`${line}\n`),
  };
}
