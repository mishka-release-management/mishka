/** What the sandbox is made of. Pure data: nothing here sends a request. */

/** One commit of a repo's history. Its files are added to, or replace, those of the commit before. */
export interface CommitBlueprint {
  message: string;
  /** ISO 8601, in UTC. Fixed, so that the same history has the same SHAs on every run. */
  date: string;
  files: Record<string, string>;
}

/** A pull request that is merged into its base branch when the sandbox is seeded. */
export interface SeedBlueprint {
  /** The head branch. */
  branch: string;
  base: string;
  title: string;
  body: string;
  /** The message and date of the pull request's one commit. */
  message: string;
  date: string;
  /** The files the commit adds or replaces. */
  files: Record<string, string>;
  /** The seed is needed while the base branch lacks this file, or this text in it. */
  needs: { path: string; contains?: string };
}

export interface RepoBlueprint {
  name: string;
  description: string;
  topics: string[];
  defaultBranch: string;
  /** Deployment environments to create. */
  environments: string[];
  /** Whether `main` gets the sandbox ruleset. */
  protectMain: boolean;
  /** One chain of commits. Each branch is a prefix of it. */
  commits: CommitBlueprint[];
  /** Branch name to the number of commits of the chain it holds. */
  branches: Record<string, number>;
  seeds: SeedBlueprint[];
}

export interface ProjectBlueprint {
  title: string;
  /** The single-select field whose options are set. */
  statusField: string;
  statusOptions: string[];
  /** The option a seeded pull request starts in. */
  seededStatus: string;
}

export interface SandboxBlueprint {
  org: string;
  /** The login of the person who owns releases here. */
  owner: string;
  repos: RepoBlueprint[];
  project: ProjectBlueprint;
}
