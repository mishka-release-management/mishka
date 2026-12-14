/**
 * A GitHub with many repos, as one installation of the App sees them: its repository list, each
 * repo's config files and open issues. No network.
 */
/** An error answer, or `'network'` for no answer at all. */
export type Failure =
  'network' | { status: number; message?: string; headers?: Record<string, string> };

export interface FakeRepo {
  /** `mishka.yml` on the default branch. */
  central?: string;
  /** `.mishka.yml`, on any branch. */
  repoFile?: string;
  issues?: { number: number; title: string; body: string }[];
  archived?: boolean;
  disabled?: boolean;
  /** Fails every read of a config file. */
  contentFailure?: Failure;
  /** Fails the issue list with this status. */
  issuesStatus?: number;
}

type Answer = [status: number, body: unknown, headers?: Record<string, string> | undefined];

/** A repo that `repos` lacks answers 404 to everything, as one the installation cannot see. */
export function fakeInstallation(repos: Record<string, FakeRepo>) {
  const sent: string[] = [];
  /** Set to fail the repository list. */
  const listing: { failure?: Failure | undefined } = {};

  const failed = (failure: Failure): Answer => {
    if (failure === 'network') throw new TypeError('fetch failed');
    const { status, message = 'Failed', headers } = failure;
    return [status, { message }, headers];
  };

  function answer(url: URL): Answer {
    const path = decodeURIComponent(url.pathname);
    if (path === '/installation/repositories') {
      if (listing.failure) return failed(listing.failure);
      const size = Number(url.searchParams.get('per_page') ?? 30);
      const page = Number(url.searchParams.get('page') ?? 1);
      const all = Object.entries(repos);
      const listed = all.slice((page - 1) * size, page * size).map(([full_name, repo]) => ({
        full_name,
        archived: repo.archived ?? false,
        disabled: repo.disabled ?? false,
      }));
      const next = new URL(url);
      next.searchParams.set('page', String(page + 1));
      const headers: Record<string, string> =
        page * size < all.length ? { link: `<${next.href}>; rel="next"` } : {};
      return [200, { total_count: all.length, repositories: listed }, headers];
    }

    const [, , owner, name, ...rest] = path.split('/');
    // GitHub reads owner and repo names in any case.
    const wanted = `${owner}/${name}`.toLowerCase();
    const repo = Object.entries(repos).find(([key]) => key.toLowerCase() === wanted)?.[1];
    const route = rest.join('/');
    const notFound: Answer = [404, { message: 'Not Found' }];
    if (!repo) return notFound;
    if (route.startsWith('contents/')) {
      if (repo.contentFailure) return failed(repo.contentFailure);
      const text = route === 'contents/mishka.yml' ? repo.central : repo.repoFile;
      if (text === undefined) return notFound;
      const content = Buffer.from(text).toString('base64');
      return [200, { type: 'file', encoding: 'base64', content }];
    }
    if (route === '') return [200, { default_branch: 'main' }];
    if (route.startsWith('branches/')) return [200, { commit: { sha: 'a'.repeat(40) } }];
    if (route === 'issues') {
      if (repo.issuesStatus) return [repo.issuesStatus, { message: 'Failed' }];
      const listed = (repo.issues ?? []).map((issue) => ({
        ...issue,
        id: 1000 + issue.number,
        state: 'open',
        updated_at: '2026-12-13T10:00:00Z',
        html_url: `https://github.com/${owner}/${name}/issues/${issue.number}`,
      }));
      return [200, listed];
    }
    return notFound;
  }

  const fetch: typeof globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    sent.push(`${init?.method ?? 'GET'} ${decodeURIComponent(url.pathname)}`);
    const [status, body, headers] = answer(url);
    const response = new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json', ...headers },
    });
    // A real response knows its URL, which pagination reads on namespaced lists.
    return Object.defineProperty(response, 'url', { value: String(input) });
  };

  return { fetch, repos, listing, sent };
}
