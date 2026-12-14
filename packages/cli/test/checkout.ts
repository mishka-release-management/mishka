import { execFileSync } from 'node:child_process';
import type { fakeGitHub } from '../../core/test/helpers/fake-github.js';

/** Git as a test sets it up, whatever the machine's own config says. */
export function git(cwd: string, ...args: string[]): string {
  const settings = ['user.name=Test', 'user.email=test@example.com', 'commit.gpgsign=false'];
  return execFileSync('git', [...settings.flatMap((setting) => ['-c', setting]), ...args], {
    cwd,
    env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' },
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  }).replace(/\n$/, '');
}

/** Commits everything in `cwd` to `main`, and returns that commit as GitHub would list it. */
export function commitAll(cwd: string): ReturnType<typeof fakeGitHub>['meta'] {
  git(cwd, 'init', '--quiet');
  git(cwd, 'symbolic-ref', 'HEAD', 'refs/heads/main');
  git(cwd, 'add', '--all');
  git(cwd, 'commit', '--quiet', '--allow-empty', '--message', 'Reviewed');
  const tree = git(cwd, 'ls-tree', '-r', '-z', 'HEAD')
    .split('\0')
    .filter(Boolean)
    .map((line) => {
      const [, mode = '', type = '', sha = '', path = ''] = /^(\S+) (\S+) (\S+)\t([^]*)$/.exec(
        line,
      )!;
      return { path, mode, type, sha };
    });
  return { head: git(cwd, 'rev-parse', 'HEAD'), tree };
}

/** Makes what is in `cwd` the reviewed config: the meta repo's `main`, on GitHub too. */
export function publish(cwd: string, github: ReturnType<typeof fakeGitHub>): void {
  Object.assign(github.meta, commitAll(cwd));
}
