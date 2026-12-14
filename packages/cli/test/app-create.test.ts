import { execFileSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import {
  chmod,
  lstat,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { get } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { appManifest, APP_HOMEPAGE, createGitHubClient, type Logger } from '@mishka-release/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadFixture, type Fixture } from '../../core/test/helpers/fake-fetch.js';
import { recordingFetch } from '../../core/test/helpers/record-bodies.js';
import { createContext } from '../src/context.js';
import { MANIFEST_FLOW_TIMEOUT_MS } from '../src/manifest-flow.js';
import { run } from '../src/program.js';
import type { Prompter } from '../src/prompts.js';

const WEBHOOK = ['--webhook-url', 'https://mishka.acme.example/webhooks'];
const CODE = 'a180b1a3d263c81bc6441d7b990bae27d4c10679';
const SECRETS = [CODE, 'NOTAREALKEY', 'whsec_REDACTED', 'PRIVATE KEY-----'];

let cwd: string;

function git(...args: string[]) {
  execFileSync('git', args, { cwd, stdio: 'ignore' });
}

beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'mishka-app-create-'));
  git('init');
  // The developer's own global ignores must not decide what these tests see.
  git('config', 'core.excludesFile', '/dev/null');
});

afterEach(async () => {
  await rm(cwd, { recursive: true, force: true });
});

const envFile = (name = '.env') => join(cwd, name);
const readEnv = (name = '.env') => readFile(envFile(name), 'utf8');
const mode = async (name = '.env') => (await stat(envFile(name))).mode & 0o777;

interface Setup {
  /** Responses to the code exchange, in order. */
  github?: (string | Fixture)[];
  prompter?: Prompter;
  /** Responses to requests made with the user's token. Without this there is no token. */
  user?: (string | Fixture)[];
}

/** Starts `mishka app create` with no network, no browser, no real token and a fake clock. */
function mishkaAppCreate(args: string[], { github, prompter, user }: Setup = {}) {
  let stdout = '';
  let stderr = '';
  const exchange = recordingFetch(...(github ?? ['app-conversion']));
  const asUser = recordingFetch(...(user ?? []));
  const signals = new EventEmitter();
  const opened: string[] = [];
  let open!: (url: string) => void;
  const browser = new Promise<string>((resolve) => (open = resolve));
  const timer = { ms: 0, expire: () => {}, cancelled: false };

  const context = createContext({
    cwd,
    prompter,
    signals,
    env: { MISHKA_DEBUG: '1' },
    output: {
      ok: (line) => (stdout += `${line}\n`),
      note: (line) => (stdout += `${line}\n`),
      fail: (line) => (stderr += `${line}\n`),
    },
    fetch: (...args) => exchange.fetch(...args),
    createClient: async (logger: Logger) => {
      if (!user) throw new Error('no token');
      return createGitHubClient({
        auth: { token: async () => 'ghs_REDACTED' },
        logger,
        fetch: asUser.fetch,
      });
    },
    async openBrowser(url) {
      opened.push(url);
      open(url);
    },
    startTimer(ms, expire) {
      Object.assign(timer, { ms, expire });
      return () => (timer.cancelled = true);
    },
  });

  const done = run(['app', 'create', ...args], context);
  return {
    done,
    signals,
    opened,
    timer,
    exchange,
    stdout: () => stdout,
    stderr: () => stderr,
    /** The start page, once the browser is opened on it. */
    async start() {
      const url = await Promise.race([
        browser,
        done.then((code) => {
          throw new Error(`exited ${code} before opening the browser: ${stderr}`);
        }),
      ]);
      const page = await (await fetch(url)).text();
      const action = new URL(unescapeHtml(/action="([^"]*)"/.exec(page)![1]!));
      const manifest = JSON.parse(unescapeHtml(/name="manifest" value="([^"]*)"/.exec(page)![1]!));
      const state = action.searchParams.get('state')!;
      const callback = (query: Record<string, string> = { code: CODE, state }) =>
        fetch(`${manifest.redirect_url}?${new URLSearchParams(query)}`);
      return { url, page, action, manifest, state, callback };
    },
  };
}

function unescapeHtml(text: string): string {
  return text
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'")
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&amp;', '&');
}

function expectNoSecrets(command: ReturnType<typeof mishkaAppCreate>) {
  for (const secret of SECRETS) {
    expect(command.stdout()).not.toContain(secret);
    expect(command.stderr()).not.toContain(secret);
  }
}

describe('mishka app create', () => {
  it('Create the App', async () => {
    const command = mishkaAppCreate(['--org', 'mishka-demo', ...WEBHOOK]);
    const { url, page, action, manifest, state, callback } = await command.start();

    expect(url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/$/);
    expect(page).toContain('<form method="post"');
    expect(page).toContain('document.forms[0].submit()');
    expect(action.origin + action.pathname).toBe(
      'https://github.com/organizations/mishka-demo/settings/apps/new',
    );
    expect(state).toMatch(/^[0-9a-f]{64}$/);
    // app-manifest.yml is generated from this, which core's manifest tests check.
    expect(manifest).toStrictEqual(
      appManifest({
        name: 'Mishka (mishka-demo)',
        url: APP_HOMEPAGE,
        webhookUrl: 'https://mishka.acme.example/webhooks',
        redirectUrl: `${url}callback`,
      }),
    );

    const response = await callback();
    expect(response.status).toBe(200);
    expect(await response.text()).toContain('You can close this tab');
    expect(await command.done).toBe(0);

    expect(command.exchange.sent()).toEqual([`POST /app-manifests/${CODE}/conversions`]);
    expect(await readEnv()).toBe(
      'MISHKA_APP_ID=123456\n' +
        'MISHKA_WEBHOOK_SECRET=whsec_REDACTED\n' +
        'MISHKA_PRIVATE_KEY="-----BEGIN RSA PRIVATE KEY-----\\nREDACTED\\nNOTAREALKEY\\n' +
        '-----END RSA PRIVATE KEY-----\\n"\n',
    );
    expect(await mode()).toBe(0o600);
    expect(command.stdout()).toContain('Created the App "mishka-mishka-demo"');
    expect(command.stdout()).toContain(
      'https://github.com/organizations/mishka-demo/settings/apps/mishka-mishka-demo',
    );
    expect(command.stdout()).toContain(
      'https://github.com/apps/mishka-mishka-demo/installations/new',
    );
    expect(command.stderr()).toContain('git does not ignore .env');
    expectNoSecrets(command);
    // The server is gone.
    await expect(fetch(url)).rejects.toThrow();
  });

  it('Callback with the wrong state', async () => {
    const command = mishkaAppCreate(WEBHOOK);
    const { state, callback } = await command.start();

    const wrong = [`${state.slice(0, -1)}${state.endsWith('0') ? '1' : '0'}`, 'short', ''];
    for (const given of wrong) {
      expect((await callback({ code: CODE, state: given })).status).toBe(400);
    }
    expect((await callback({ code: CODE })).status).toBe(400);
    expect(command.exchange.sent()).toEqual([]);
    await expect(readEnv()).rejects.toThrow();

    // It is still waiting for the real one.
    expect((await callback()).status).toBe(200);
    expect(await command.done).toBe(0);
  });

  it('Existing credentials are kept', async () => {
    const before = 'OTHER=1\nMISHKA_APP_ID=999\n';
    await writeFile(envFile(), before);

    const command = mishkaAppCreate(WEBHOOK);

    expect(await command.done).toBe(1);
    expect(command.opened).toEqual([]);
    expect(command.exchange.sent()).toEqual([]);
    expect(await readEnv()).toBe(before);
    expect(command.stderr()).toContain('.env already sets MISHKA_APP_ID. Use --force');
  });

  it.each([
    ['export MISHKA_PRIVATE_KEY="old"\n'],
    ['  MISHKA_WEBHOOK_SECRET = old\n'],
    ['MISHKA_APP_ID=\n'],
    ['\uFEFFMISHKA_APP_ID=1\r\n'],
  ])('refuses %j without --force, before anything else', async (before) => {
    await writeFile(envFile(), before);

    // Even a bad --org is not looked at first.
    const command = mishkaAppCreate(['--org', 'a/b']);

    expect(await command.done).toBe(1);
    expect(command.stderr()).toContain('already sets');
    expect(await readEnv()).toBe(before);
  });

  it('--force replaces the credentials, keeps other lines and leaves the file private', async () => {
    await writeFile(
      envFile(),
      '# local settings\nPORT=3000\nMISHKA_APP_ID=999\n' +
        'MISHKA_PRIVATE_KEY="-----BEGIN KEY-----\nold\n-----END KEY-----"\n' +
        'NOTE="first\nMISHKA_APP_ID=not an assignment"\nLAST=1',
    );
    await chmod(envFile(), 0o644);

    const command = mishkaAppCreate([...WEBHOOK, '--force']);
    await (await command.start()).callback();

    expect(await command.done).toBe(0);
    const text = await readEnv();
    expect(text).toMatch(
      /^# local settings\nPORT=3000\nNOTE="first\nMISHKA_APP_ID=not an assignment"\nLAST=1\nMISHKA_APP_ID=123456\n/,
    );
    expect(text).not.toContain('old');
    expect(text).not.toContain('999');
    expect(await mode()).toBe(0o600);
    expect((await readdir(cwd)).sort()).toEqual(['.env', '.git']);
  });

  it('writes through a symlinked env file and says nothing when git ignores it', async () => {
    await writeFile(join(cwd, '.gitignore'), 'secrets.env\nshared.env\n');
    await writeFile(envFile('shared.env'), 'PORT=1\n');
    await symlink('shared.env', envFile('secrets.env'));

    const command = mishkaAppCreate([...WEBHOOK, '--env-file', 'secrets.env']);
    await (await command.start()).callback();

    expect(await command.done).toBe(0);
    expect((await lstat(envFile('secrets.env'))).isSymbolicLink()).toBe(true);
    expect(await readEnv('shared.env')).toContain('PORT=1\nMISHKA_APP_ID=123456\n');
    expect(await mode('shared.env')).toBe(0o600);
    expect(command.stderr()).toBe('');
  });

  it('uses the account and its login without --org, and escapes the manifest', async () => {
    const personal = mishkaAppCreate(WEBHOOK, { user: ['rest-user'] });
    const first = await personal.start();
    expect(first.action.pathname).toBe('/settings/apps/new');
    expect(first.manifest.name).toBe('Mishka (octocat)');
    await first.callback();
    expect(await personal.done).toBe(0);
    expect(personal.stdout()).toContain('https://github.com/settings/apps/mishka-mishka-demo');

    const name = `"'><script>alert(1)</script>&amp;`;
    const named = mishkaAppCreate([...WEBHOOK, '--name', name, '--force']);
    const second = await named.start();
    expect(second.page).not.toContain('<script>alert');
    expect(second.manifest.name).toBe(name);
    named.signals.emit('SIGINT');
    expect(await named.done).toBe(130);
  });

  it('asks for the webhook URL when there is a terminal', async () => {
    const prompter: Prompter = {
      async text(question) {
        expect(question.validate?.('nonsense')).toBeDefined();
        return 'https://asked.example/webhooks';
      },
      confirm: async () => false,
    };

    const command = mishkaAppCreate([], { prompter });
    const { manifest, callback } = await command.start();

    expect(manifest.name).toBe('Mishka');
    expect(manifest.hook_attributes.url).toBe('https://asked.example/webhooks');
    await callback();
    expect(await command.done).toBe(0);
  });

  it.each([
    [[], 'Missing --webhook-url'],
    [['--webhook-url', 'ftp://acme.example'], 'Invalid --webhook-url'],
    [[...WEBHOOK, '--org', 'acme/../x'], 'Invalid --org'],
    [[...WEBHOOK, '--env-file', 'missing/.env'], 'ENOENT'],
  ])('fails on %j without opening the browser', async (args, problem) => {
    const command = mishkaAppCreate(args);

    expect(await command.done).toBe(1);
    expect(command.opened).toEqual([]);
    expect(command.stderr()).toContain(problem);
  });

  it('gives up after 10 minutes and writes nothing', async () => {
    const command = mishkaAppCreate(WEBHOOK);
    const { url } = await command.start();

    expect(command.timer.ms).toBe(MANIFEST_FLOW_TIMEOUT_MS);
    expect(MANIFEST_FLOW_TIMEOUT_MS).toBe(600_000);
    command.timer.expire();

    expect(await command.done).toBe(1);
    expect(command.stderr()).toContain('Gave up after 10 minutes');
    await expect(readEnv()).rejects.toThrow();
    await expect(fetch(url)).rejects.toThrow();
  });

  it.each(['SIGINT', 'SIGTERM'])('Stopped with Ctrl-C: %s exits 130', async (signal) => {
    const command = mishkaAppCreate(WEBHOOK);
    await command.start();

    command.signals.emit(signal);

    expect(await command.done).toBe(130);
    await expect(readEnv()).rejects.toThrow();
    expect(command.timer.cancelled).toBe(true);
    expect(command.signals.listenerCount('SIGINT')).toBe(0);
    expect(command.signals.listenerCount('SIGTERM')).toBe(0);
  });

  it('turns away a request for another host name, and a callback without a usable code', async () => {
    const command = mishkaAppCreate(WEBHOOK);
    const { url, state, callback } = await command.start();

    const rebound = await new Promise<{ status: number; body: string }>((resolve, reject) => {
      get(url, { headers: { host: 'attacker.example' } }, (response) => {
        let body = '';
        response.on('data', (chunk: Buffer) => (body += chunk.toString()));
        response.on('end', () => resolve({ status: response.statusCode!, body }));
      }).on('error', reject);
    });
    expect(rebound.status).toBe(403);
    expect(rebound.body).not.toContain(state);

    expect((await callback({ state })).status).toBe(400);
    expect((await callback({ state, code: '../../user' })).status).toBe(400);
    expect((await fetch(url, { method: 'POST' })).status).toBe(405);
    expect((await fetch(`${url}favicon.ico`)).status).toBe(404);
    expect(command.exchange.sent()).toEqual([]);

    command.signals.emit('SIGINT');
    expect(await command.done).toBe(130);
  });

  it('sends the code exchange without a token', async () => {
    const command = mishkaAppCreate(WEBHOOK);
    await (await command.start()).callback();

    expect(await command.done).toBe(0);
    expect(command.exchange.requests).toHaveLength(1);
    expect(command.exchange.requests[0]?.headers).not.toHaveProperty('authorization');
  });

  it('finishes when the browser goes away during the code exchange', async () => {
    const abort = new AbortController();
    const command = mishkaAppCreate(WEBHOOK);
    const { manifest, state } = await command.start();
    const query = new URLSearchParams({ code: CODE, state });
    const replay = command.exchange.fetch;
    command.exchange.fetch = async (...args) => {
      abort.abort();
      await new Promise((resolve) => setTimeout(resolve, 50));
      return replay(...args);
    };
    await expect(
      fetch(`${manifest.redirect_url}?${query}`, { signal: abort.signal }),
    ).rejects.toThrow();

    expect(await command.done).toBe(0);
    expect(await readEnv()).toContain('MISHKA_APP_ID=123456');
  });

  it('reports a refused code without printing it', async () => {
    const refused: Fixture = {
      status: 404,
      headers: { 'content-type': 'application/json' },
      body: { message: `Not Found ${CODE}` },
    };
    const command = mishkaAppCreate(WEBHOOK, { github: [refused] });

    expect((await (await command.start()).callback()).status).toBe(500);

    expect(await command.done).toBe(2);
    expect(command.stderr()).toContain('GitHub did not exchange the manifest code (HTTP 404).');
    expectNoSecrets(command);
    await expect(readEnv()).rejects.toThrow();
  });

  const LIST = 'https://github.com/organizations/mishka-demo/settings/apps';
  const PAGE = `${LIST}/mishka-mishka-demo`;

  it.each([
    ['both the slug and the page', { webhook_secret: null }, PAGE],
    ['only the slug', { html_url: 'https://evil.example/apps/other' }, PAGE],
    ['only the page', { slug: '../x' }, PAGE],
    ['neither', { slug: null, html_url: 'https://github.com.evil.example/apps/x' }, LIST],
  ])('Unusable answer from GitHub: %s', async (_, change, settings) => {
    const fixture = loadFixture('app-conversion');
    const broken = { ...fixture, body: { ...(fixture.body as object), ...change } };
    const command = mishkaAppCreate(['--org', 'mishka-demo', ...WEBHOOK], { github: [broken] });

    await (await command.start()).callback();

    expect(await command.done).toBe(2);
    expect(command.stderr()).toContain(`no usable ${Object.keys(change).join(', ')}`);
    expect(command.stderr()).toContain('Its App ID is 123456.');
    expect(command.stderr()).toContain(
      "Generate a private key and set a webhook secret in the App's settings, then add " +
        'MISHKA_APP_ID, MISHKA_PRIVATE_KEY, MISHKA_WEBHOOK_SECRET to .env yourself.',
    );
    expect(command.stderr()).toContain(`Settings: ${settings}\n`);
    expect(command.stderr()).not.toContain('evil');
    expectNoSecrets(command);
    await expect(readEnv()).rejects.toThrow();
  });

  it('says where to clean up when the credentials cannot be written', async () => {
    const command = mishkaAppCreate(['--org', 'mishka-demo', ...WEBHOOK]);
    const { callback } = await command.start();
    // Someone fills the file while the browser is open.
    await writeFile(envFile(), 'MISHKA_APP_ID=1\n');

    expect((await callback()).status).toBe(500);

    expect(await command.done).toBe(1);
    expect(await readEnv()).toBe('MISHKA_APP_ID=1\n');
    expect(command.stderr()).toContain('GitHub created the App "mishka-mishka-demo"');
    expect(command.stderr()).toContain(
      'https://github.com/organizations/mishka-demo/settings/apps/mishka-mishka-demo',
    );
    expectNoSecrets(command);
  });
});
