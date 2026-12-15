/**
 * Git object hashing, so the sandbox can know the SHA of every commit it will write before it
 * writes any, and compare it with what a branch holds.
 */
import { createHash } from 'node:crypto';

export const FILE_MODE = '100644';

/** Who wrote a commit, and when. */
export interface Signature {
  name: string;
  email: string;
  /** ISO 8601, in UTC. */
  date: string;
}

export interface CommitObject {
  tree: string;
  parents: string[];
  author: Signature;
  committer: Signature;
  message: string;
}

const sha1 = (...parts: (string | Buffer)[]): string => {
  const hash = createHash('sha1');
  for (const part of parts) hash.update(part);
  return hash.digest('hex');
};

function object(type: string, body: Buffer): string {
  return sha1(`${type} ${body.length}\0`, body);
}

export const blobSha = (content: string): string => object('blob', Buffer.from(content, 'utf8'));

interface Directory {
  files: Map<string, string>;
  dirs: Map<string, Directory>;
}

function nest(files: Readonly<Record<string, string>>): Directory {
  const root: Directory = { files: new Map(), dirs: new Map() };
  for (const [path, sha] of Object.entries(files)) {
    const parts = path.split('/');
    const name = parts.pop()!;
    let dir = root;
    for (const part of parts) {
      let next = dir.dirs.get(part);
      if (!next) dir.dirs.set(part, (next = { files: new Map(), dirs: new Map() }));
      dir = next;
    }
    dir.files.set(name, sha);
  }
  return root;
}

function directorySha(dir: Directory): string {
  // Git sorts entries by name, with a directory's name taken to end in "/".
  const entries = [
    ...[...dir.files].map(([name, sha]) => ({ key: name, mode: FILE_MODE, name, sha })),
    ...[...dir.dirs].map(([name, child]) => ({
      key: `${name}/`,
      mode: '40000',
      name,
      sha: directorySha(child),
    })),
  ].sort((a, b) => Buffer.from(a.key).compare(Buffer.from(b.key)) as number);
  const body = Buffer.concat(
    entries.map(({ mode, name, sha }) =>
      Buffer.concat([Buffer.from(`${mode} ${name}\0`), Buffer.from(sha, 'hex')]),
    ),
  );
  return object('tree', body);
}

/** The SHA of the tree that holds files with these blob SHAs, by path. */
export const treeSha = (blobs: Readonly<Record<string, string>>): string =>
  directorySha(nest(blobs));

/** The SHAs of the blobs of `files`, by path. */
export function blobShas(files: Readonly<Record<string, string>>): Record<string, string> {
  return Object.fromEntries(Object.entries(files).map(([path, text]) => [path, blobSha(text)]));
}

const signatureLine = (role: string, { name, email, date }: Signature) =>
  `${role} ${name} <${email}> ${Math.floor(Date.parse(date) / 1000)} +0000`;

export function commitSha(commit: CommitObject): string {
  const lines = [
    `tree ${commit.tree}`,
    ...commit.parents.map((parent) => `parent ${parent}`),
    signatureLine('author', commit.author),
    signatureLine('committer', commit.committer),
    '',
    commit.message,
  ];
  return object('commit', Buffer.from(lines.join('\n'), 'utf8'));
}
