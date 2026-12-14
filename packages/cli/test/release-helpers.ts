import { copyFile, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createGitHubClient, type Logger } from '@mishka-release/core';
import { loadFixture, type Fixture } from '../../core/test/helpers/fake-fetch.js';
import { routeFetch } from '../../core/test/helpers/route-fetch.js';
import { createContext } from '../src/context.js';
import { run } from '../src/program.js';
import { commitAll } from './checkout.js';

export const REPO = 'acme/demo-meta';

const CONFIG = fileURLToPath(
  new URL('../../core/test/fixtures/config/status/mishka.yml', import.meta.url),
);

export type Routes = Record<string, string | Fixture>;

export const releaseRoutes = (open = 'release/open-one', repo = REPO): Routes => ({
  [`GET /repos/${repo}/issues`]: open,
  [`GET /repos/${repo}/issues/42/comments`]: 'release/comments',
  'POST /graphql': 'release/edits',
});

/** The release's comments, plus a waiver for prod's gate by a user who is not an owner. */
export function forgedRoutes(): Routes {
  const recorded = loadFixture('release/comments');
  const comments = recorded.body as object[];
  const forged = {
    ...comments[0],
    id: 999,
    user: { login: 'mallory', id: 2 },
    body:
      '<!-- mishka:event {"v":1,"type":"gate.waived","gate":"cr-approved","environment":"prod",' +
      '"reason":"Forged","at":"2026-12-06T10:00:00Z","actor":"octocat"} -->',
    html_url: `https://github.com/${REPO}/issues/42#issuecomment-999`,
  };
  return {
    ...releaseRoutes(),
    [`GET /repos/${REPO}/issues/42/comments`]: { ...recorded, body: [...comments, forged] },
  };
}

/** What the check for a reviewed config asks GitHub, when `cwd` matches `main`. */
export function reviewedRoutes(cwd: string, repo = REPO): Routes {
  const { head, tree } = commitAll(cwd);
  const json = (body: unknown): Fixture => ({
    status: 200,
    headers: { 'content-type': 'application/json' },
    body,
  });
  return {
    [`GET /repos/${repo}`]: json({ default_branch: 'main' }),
    [`GET /repos/${repo}/branches/main`]: json({ commit: { sha: head } }),
    [`GET /repos/${repo}/git/trees/${head}`]: json({ sha: head, truncated: false, tree }),
  };
}

/** A directory with the meta repo's `mishka.yml`. The caller removes it. */
export async function metaDirectory(): Promise<string> {
  const cwd = await mkdtemp(join(tmpdir(), 'mishka-release-'));
  await copyFile(CONFIG, join(cwd, 'mishka.yml'));
  return cwd;
}

/** Runs `mishka <argv>` there against recorded responses. */
export async function mishka(
  cwd: string,
  argv: string[],
  routes: Routes = releaseRoutes(),
  originRepo: (directory: string) => Promise<string | undefined> = async () => REPO,
) {
  let stdout = '';
  let stderr = '';
  const meta = (await originRepo(cwd)) ?? REPO;
  const fake = routeFetch({ ...reviewedRoutes(cwd, meta), ...routes });
  const context = createContext({
    cwd,
    prompter: undefined,
    env: {},
    originRepo,
    output: {
      ok: (line) => (stdout += `✓ ${line}\n`),
      note: (line) => (stdout += `${line}\n`),
      fail: (line) => (stderr += `${line}\n`),
    },
    createClient: (logger: Logger) =>
      createGitHubClient({
        auth: { token: async () => 'ghs_REDACTED' },
        logger,
        fetch: fake.fetch,
      }),
  });
  const code = await run(argv, context);
  return { code, stdout, stderr, sent: fake.sent };
}
