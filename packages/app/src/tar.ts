/**
 * Checks a tar archive before the system `tar` extracts it. It is stricter than `tar` on purpose:
 * only what `git archive` writes for files and folders passes, so that there is nothing two tar
 * programs could read differently, and nothing that can reach outside the folder.
 */

const BLOCK = 512;
/** Permission bits only: no setuid, setgid or sticky. */
const SPECIAL_BITS = 0o7000;
/** The pax records that are let through: a long name, and what changes nothing about it. */
const PAX_FILE_KEYS = new Set(['path', 'mtime']);
const PAX_GLOBAL_KEYS = new Set(['comment']);
const REFUSED_TYPES: Record<string, string> = {
  '1': 'a hard link',
  '2': 'a symbolic link',
  '3': 'a device',
  '4': 'a device',
  '6': 'a named pipe',
};

export class UnsafeArchiveError extends Error {
  override readonly name = 'UnsafeArchiveError';
}

const refuse = (why: string): never => {
  throw new UnsafeArchiveError(`Refused the archive: ${why}.`);
};

/** A field's text, up to its first NUL. */
function field(header: Buffer, start: number, length: number): string {
  const bytes = header.subarray(start, start + length);
  const end = bytes.indexOf(0);
  return bytes.subarray(0, end === -1 ? length : end).toString('utf8');
}

/** An octal number field. The binary form some tar programs write is refused. */
function octal(header: Buffer, start: number, length: number): number {
  const [, digits] =
    /^([0-7]+)[\0 ]*$/.exec(header.toString('latin1', start, start + length)) ?? [];
  return digits === undefined
    ? refuse('a header has a number that is not octal')
    : parseInt(digits, 8);
}

function checkHeader(header: Buffer): void {
  // The checksum is of the header with its own field read as spaces.
  let sum = 0;
  for (let i = 0; i < BLOCK; i += 1) sum += i >= 148 && i < 156 ? 32 : header[i]!;
  if (sum !== octal(header, 148, 8)) refuse('a header has a wrong checksum');
  if (header.toString('latin1', 257, 263) !== 'ustar\0') refuse('it is not a ustar archive');
}

/** The `length key=value\n` records of a pax header. */
function paxRecords(data: Buffer, allowed: ReadonlySet<string>): Map<string, string> {
  const records = new Map<string, string>();
  for (let start = 0; start < data.length;) {
    const space = data.indexOf(32, start);
    const digits = data.toString('latin1', start, Math.max(start, space));
    const end = start + Number(digits);
    if (!/^[1-9]\d*$/.test(digits) || end > data.length || data[end - 1] !== 10) {
      refuse('a pax header is malformed');
    }
    const record = data.toString('utf8', space + 1, end - 1);
    const equals = record.indexOf('=');
    const key = record.slice(0, Math.max(0, equals));
    if (!allowed.has(key) || records.has(key)) refuse('a pax header has a record it may not');
    records.set(key, record.slice(equals + 1));
    start = end;
  }
  return records;
}

/** The path's segments. A name that could be read as another, or lead elsewhere, is refused. */
function segments(path: string): string[] {
  // Control characters include the newline. U+FFFD stands for bytes that are not UTF-8.
  if (/[\p{Cc}�]/u.test(path)) refuse('a name has a control character or is not UTF-8');
  const parts = path.split('/');
  // An absolute path starts with an empty segment.
  if (parts.some((part) => part === '' || part === '.' || part === '..')) {
    refuse('a name is absolute, or has a segment that is empty, "." or ".."');
  }
  return parts;
}

/**
 * Passes an uncompressed tar archive of files and folders that all sit under one top folder.
 *
 * @throws UnsafeArchiveError for anything else.
 */
export function checkTar(tar: Buffer, maxEntries: number): void {
  if (tar.length % BLOCK !== 0) refuse('it is cut short');
  let root: string | undefined;
  /** The name a pax header gave the entry that follows it. */
  let pax: Map<string, string> | undefined;
  let entries = 0;

  for (let offset = 0; offset < tar.length;) {
    const header = tar.subarray(offset, offset + BLOCK);
    offset += BLOCK;
    if (header.every((byte) => byte === 0)) {
      // Nothing may hide after the end, where one tar program looks and another does not.
      if (pax || tar.subarray(offset).some((byte) => byte !== 0)) refuse('it goes on past its end');
      return;
    }
    checkHeader(header);
    if ((entries += 1) > maxEntries) refuse(`it has more than ${maxEntries} entries`);

    const type = String.fromCharCode(header[156]!);
    const size = octal(header, 124, 12);
    const padded = Math.ceil(size / BLOCK) * BLOCK;
    if (offset + padded > tar.length) refuse('it is cut short');
    const data = tar.subarray(offset, offset + size);
    offset += padded;

    if (type === 'x' || type === 'g') {
      if (pax) refuse('a pax header is not followed by its entry');
      const records = paxRecords(data, type === 'x' ? PAX_FILE_KEYS : PAX_GLOBAL_KEYS);
      if (type === 'x') pax = records;
      continue;
    }

    const directory = type === '5';
    if (!directory && type !== '0' && type !== '\0') {
      refuse(`it holds ${REFUSED_TYPES[type] ?? 'an entry of an unknown type'}`);
    }
    if (directory && size !== 0) refuse('a folder has content');
    if (octal(header, 100, 8) & SPECIAL_BITS) refuse('an entry is setuid, setgid or sticky');

    const prefix = field(header, 345, 155);
    const name = pax?.get('path') ?? (prefix ? `${prefix}/` : '') + field(header, 0, 100);
    pax = undefined;
    const parts = segments(directory ? name.replace(/\/$/, '') : name);
    root ??= parts[0];
    if (parts[0] !== root) refuse('it has more than one top folder');
  }
  refuse('it is cut short');
}
