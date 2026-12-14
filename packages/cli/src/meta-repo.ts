import type { CliContext } from './context.js';
import { UsageError } from './errors.js';

/** The meta repo named by the `origin` remote of the directory the command runs in. */
export async function requireMetaRepo(context: CliContext, command: string): Promise<string> {
  const metaRepo = await context.originRepo(context.cwd);
  if (metaRepo) return metaRepo;
  throw new UsageError(
    `Cannot tell which repository is the meta repo: run "mishka ${command}" at the root of ` +
      'the meta repo, with a GitHub "origin" remote.',
  );
}
