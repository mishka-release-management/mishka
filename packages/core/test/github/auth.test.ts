import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createGitHubClient,
  GitHubAuthError,
  selfManagedTokenAuth,
  type SelfManagedAuthOptions,
} from '../../src/index.js';
import { fakeFetch } from '../helpers/fake-fetch.js';

const execFile = vi.hoisted(() => vi.fn());
vi.mock('node:child_process', () => ({ execFile }));

/** Creates a client, makes one request and returns the authorization header it sent. */
async function authorizationFor(options: SelfManagedAuthOptions): Promise<string | undefined> {
  const { fetch, requests } = fakeFetch('rest-user');
  const client = await createGitHubClient({ auth: selfManagedTokenAuth(options), fetch });
  await client.rest.users.getAuthenticated();
  return requests[0]?.headers['authorization'];
}

beforeEach(() => {
  execFile.mockReset();
});

describe('Token resolution in self-managed mode', () => {
  it('Token from environment', async () => {
    const runGh = vi.fn(async () => 'ghs_REDACTED_GH\n');
    const env = { GH_TOKEN: 'ghs_REDACTED_ENV', GITHUB_TOKEN: 'ghs_REDACTED_ACTIONS' };

    await expect(authorizationFor({ env, runGh })).resolves.toBe('token ghs_REDACTED_ENV');
    expect(runGh).not.toHaveBeenCalled();
  });

  it('Token from GITHUB_TOKEN', async () => {
    const runGh = vi.fn(async () => 'ghs_REDACTED_GH\n');
    const env = { GH_TOKEN: '', GITHUB_TOKEN: 'ghs_REDACTED_ACTIONS' };

    await expect(authorizationFor({ env, runGh })).resolves.toBe('token ghs_REDACTED_ACTIONS');
    expect(runGh).not.toHaveBeenCalled();
  });

  it('Token from gh CLI', async () => {
    const runGh = vi.fn(async () => 'ghs_REDACTED_GH\n');

    await expect(authorizationFor({ env: {}, runGh })).resolves.toBe('token ghs_REDACTED_GH');
    expect(runGh).toHaveBeenCalledOnce();
  });

  it.each([
    ['gh fails', () => Promise.reject(new Error('spawn gh ENOENT'))],
    ['gh prints nothing', async () => '\n'],
  ])('No token available: %s', async (_case, runGh) => {
    const { fetch, requests } = fakeFetch();
    const auth = selfManagedTokenAuth({ env: {}, runGh });

    const error = await createGitHubClient({ auth, fetch }).catch((reason: unknown) => reason);

    expect(error).toBeInstanceOf(GitHubAuthError);
    expect(error).toMatchObject({ exitCode: 2 });
    expect((error as Error).message).toContain('GH_TOKEN');
    expect((error as Error).message).toContain('gh auth login');
    expect(requests).toHaveLength(0);
  });
});

describe('the default gh runner', () => {
  type Callback = (error: Error | null, stdout: string) => void;

  afterEach(() => {
    execFile.mockReset();
  });

  it('runs "gh auth token" without a shell, with a 5 second timeout, once', async () => {
    execFile.mockImplementation((_file, _args, _options, callback: Callback) => {
      callback(null, 'ghs_REDACTED_GH\n');
    });
    const auth = selfManagedTokenAuth({ env: {} });

    await expect(auth.token()).resolves.toBe('ghs_REDACTED_GH');
    await auth.token();

    expect(execFile).toHaveBeenCalledOnce();
    expect(execFile).toHaveBeenCalledWith(
      'gh',
      ['auth', 'token'],
      { timeout: 5000 },
      expect.any(Function),
    );
  });

  it('turns a failing gh into an auth error that does not repeat its output', async () => {
    execFile.mockImplementation((_file, _args, _options, callback: Callback) => {
      callback(new Error('Command failed: ghs_REDACTED_GH'), '');
    });

    const error = await selfManagedTokenAuth({ env: {} })
      .token()
      .catch((reason: unknown) => reason);

    expect(error).toBeInstanceOf(GitHubAuthError);
    expect((error as Error).message).not.toContain('ghs_REDACTED_GH');
  });
});
