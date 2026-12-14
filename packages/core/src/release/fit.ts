/**
 * Keeps an issue body that Mishka writes under GitHub's limit of 65,536 characters. What is left out is
 * still on GitHub: the pull requests behind the compare link, a hook's words in its audit event.
 */
import { renderIssueBody, type PrechecksView, type TestingView } from '../render/render.js';

/** Under 60,000 with the line that ties a sub-issue to its release. */
export const MAX_BODY = 59_900;

/** The largest `n` up to `max` for which the body built with it fits. */
export function largest(max: number, build: (n: number) => string): string {
  const whole = build(max);
  if (whole.length <= MAX_BODY) return whole;
  let fits = 0;
  let over = max;
  while (over - fits > 1) {
    const middle = Math.floor((fits + over) / 2);
    if (build(middle).length <= MAX_BODY) fits = middle;
    else over = middle;
  }
  return build(fits);
}

type TestingRepo = TestingView['repos'][number];
type PrechecksRepo = PrechecksView['repos'][number];

/**
 * The repo listing at most `limit` pull requests, and saying how many are left out. The oldest
 * go first, and those added mid-release only once no other is left.
 */
export function limitPrs(repo: TestingRepo, limit: number, compareUrl?: string): TestingRepo {
  const hidden = repo.prs.length - limit;
  if (hidden <= 0) return repo;
  const count = `${hidden} more pull request${hidden === 1 ? '' : 's'}`;
  const more = `…and ${count}; see the compare link`;
  // The list is oldest merge first, which a stable sort keeps within each group.
  const byWorth = [...repo.prs].sort((a, b) => Number(!!a.midRelease) - Number(!!b.midRelease));
  const dropped = new Set(byWorth.slice(0, hidden));
  const prs = repo.prs.filter((pr) => !dropped.has(pr));
  return { ...repo, prs, more, ...(compareUrl !== undefined && { moreUrl: compareUrl }) };
}

/** The repo with summaries cut to `limit` characters. */
export function cutSummaries(repo: PrechecksRepo, limit: number): PrechecksRepo {
  return {
    ...repo,
    items: repo.items.map((item) =>
      item.summary.length > limit
        ? { ...item, summary: `${item.summary.slice(0, limit)}… (cut)` }
        : item,
    ),
  };
}

/** The Testing body, listing as many pull requests per repo as fit. */
export function testingBody(view: TestingView, compareUrls: Record<string, string>): string {
  const longest = Math.max(0, ...view.repos.map(({ prs }) => prs.length));
  return largest(longest, (limit) =>
    renderIssueBody('testing', {
      repos: view.repos.map((repo) => limitPrs(repo, limit, compareUrls[repo.name])),
    }),
  );
}

/** The Prechecks body, with long summaries cut. Every item and checkbox is kept. */
export function prechecksBody(view: PrechecksView): string {
  const longest = Math.max(
    0,
    ...view.repos.flatMap(({ items }) => items.map(({ summary }) => summary.length)),
  );
  return largest(longest, (limit) =>
    renderIssueBody('prechecks', { repos: view.repos.map((repo) => cutSummaries(repo, limit)) }),
  );
}
