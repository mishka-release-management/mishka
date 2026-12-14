/** Builds tar archives byte by byte, so that tests can make ones no honest tool would. */
import { gzipSync } from 'node:zlib';

export interface Entry {
  name: string;
  /** A tar type flag; `0` is a file and `5` a folder. */
  type?: string;
  content?: string;
  link?: string;
  mode?: number;
  prefix?: string;
}

export function header({ name, type = '0', content = '', link = '', mode, prefix = '' }: Entry) {
  const block = Buffer.alloc(512);
  const octal = (value: number, offset: number, length: number) =>
    block.write(`${value.toString(8).padStart(length - 1, '0')}\0`, offset, 'latin1');
  block.write(name, 0, 100);
  octal(mode ?? (type === '5' ? 0o775 : 0o664), 100, 8);
  octal(0, 108, 8);
  octal(0, 116, 8);
  octal(Buffer.byteLength(content), 124, 12);
  octal(0, 136, 12);
  block.fill(' ', 148, 156);
  block.write(type, 156, 1, 'latin1');
  block.write(link, 157, 100);
  block.write('ustar\u000000', 257, 'latin1');
  block.write(prefix, 345, 155);
  octal(
    block.reduce((sum, byte) => sum + byte, 0),
    148,
    8,
  );
  return block;
}

function entry(spec: Entry): Buffer {
  const content = Buffer.from(spec.content ?? '');
  const padding = Buffer.alloc((512 - (content.length % 512)) % 512);
  return Buffer.concat([header(spec), content, padding]);
}

export const paxRecord = (key: string, value: string): string => {
  const rest = ` ${key}=${value}\n`;
  let length = Buffer.byteLength(rest) + 1;
  while (String(length).length + Buffer.byteLength(rest) !== length) length += 1;
  return `${length}${rest}`;
};

export const tar = (...entries: Entry[]): Buffer =>
  Buffer.concat([...entries.map(entry), Buffer.alloc(1024)]);

/** A tarball as GitHub serves one: everything under one top folder. */
export const tarball = (files: Record<string, string>, root = 'acme-demo-meta-fffffff'): Buffer =>
  gzipSync(
    tar(
      { name: `${root}/`, type: '5' },
      ...Object.entries(files).map(([name, content]) => ({
        name: `${root}/${name}`,
        content,
        mode: 0o775,
      })),
    ),
  );
