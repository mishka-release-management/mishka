/** Splits `owner/name`, as `mishka.yml` writes a repository, into the parameters REST wants. */
export function repoParams(repo: string): { owner: string; repo: string } {
  const [owner, name, ...rest] = repo.split('/');
  if (!owner || !name || rest.length > 0) {
    throw new Error(`Repository must be "owner/name": ${repo}`);
  }
  return { owner, repo: name };
}
