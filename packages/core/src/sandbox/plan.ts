/**
 * Compares what exists with the blueprint and lists the writes that close the gap, in the order
 * they must run. Planning reads; only `apply` writes.
 */
import {
  getRepoWorkflowPermissions,
  sameWorkflowPermissions,
  setRepoWorkflowPermissions,
  WRITE_AND_APPROVE,
} from '../github/adapters/actions-settings.js';
import {
  createBlob,
  createCommit,
  createTree,
  deleteBranch,
  deleteTag,
  getBranchSha,
  getCommitTree,
  setBranch,
} from '../github/adapters/git-data.js';
import { closeIssueAsNotPlanned } from '../github/adapters/open-issues.js';
import { getOrgWorkflowPermissions, setOrgWorkflowPermissions } from '../github/adapters/orgs.js';
import {
  addToProject,
  createOrgProject,
  deleteProjectItem,
  linkRepoToProject,
  setStatusOptions,
  type Project,
} from '../github/adapters/projects.js';
import {
  closePull,
  createPull,
  findPullsByBranch,
  mergePull,
  type PullSummary,
} from '../github/adapters/pull-requests.js';
import {
  createEnvironment,
  createPublicRepo,
  createRuleset,
  ensureTopics,
  findRuleset,
  getRepoSummary,
  listEnvironments,
  setDefaultBranch,
  updateRuleset,
  type Ruleset,
  type RulesetSpec,
} from '../github/adapters/repo-settings.js';
import type { GitHubClient } from '../github/client.js';
import { GitHubApiError } from '../github/errors.js';
import {
  ADMIN_ROLE_ID,
  branchBase,
  resolveHistory,
  RULESET_NAME,
  sandboxBlueprint,
  seedCommit,
  type RepoBlueprint,
  type SandboxBlueprint,
  type SeedBlueprint,
} from './blueprint.js';
import { blobSha } from './git-objects.js';
import { readSandbox, type RepoState, type SandboxState } from './state.js';

/** Only a warning: the step went on without doing everything it set out to. */
export type StepResult = void | { warning: string };

export interface SandboxStep {
  /** What the step does, as a command: "create repo demo-api". Dry runs print "would " before it. */
  description: string;
  /** What it did: "created repo demo-api". */
  done: string;
  apply(): Promise<StepResult>;
}

export interface SandboxPlan {
  org: string;
  owner: string;
  reset: boolean;
  /** Empty when the sandbox is as it should be. */
  steps: SandboxStep[];
  /** What the person should know, such as a branch that has moved on. */
  notes: string[];
  links: { repos: { name: string; url: string }[]; project: string };
}

const PAST: Record<string, string> = {
  add: 'added',
  close: 'closed',
  create: 'created',
  delete: 'deleted',
  link: 'linked',
  rewind: 'rewound',
  seed: 'seeded',
  set: 'set',
  update: 'updated',
};

const step = (verb: keyof typeof PAST, rest: string, apply: SandboxStep['apply']): SandboxStep => ({
  description: `${verb} ${rest}`,
  done: `${PAST[verb]} ${rest}`,
  apply,
});

/** What the steps of one run share: what earlier steps made, for later steps to use. */
interface Run {
  client: GitHubClient;
  blueprint: SandboxBlueprint;
  project: Project | undefined;
  /** The SHAs GitHub gave each repo's chain of commits, as far as it is written. */
  history: Map<string, string[]>;
  blobs: Set<string>;
  seeded: Map<string, PullSummary>;
  sleep: (ms: number) => Promise<void>;
}

/** The pull request rule asks for no approvals, so one person can run the whole sandbox. */
function rulesetSpec(): RulesetSpec {
  return {
    name: RULESET_NAME,
    target: 'branch',
    enforcement: 'active',
    conditions: { ref_name: { include: ['refs/heads/main'], exclude: [] } },
    rules: [
      {
        type: 'pull_request',
        parameters: {
          required_approving_review_count: 0,
          dismiss_stale_reviews_on_push: false,
          require_code_owner_review: false,
          require_last_push_approval: false,
          required_review_thread_resolution: false,
        },
      },
      { type: 'non_fast_forward' },
      { type: 'deletion' },
    ],
    bypass_actors: [
      { actor_id: ADMIN_ROLE_ID, actor_type: 'RepositoryRole', bypass_mode: 'always' },
    ],
  };
}

function rulesetMatches(found: Ruleset, wanted: RulesetSpec): boolean {
  const types = (rules: { type: string }[]) =>
    rules
      .map(({ type }) => type)
      .sort()
      .join();
  const approvals = (rules: Ruleset['rules']) =>
    rules.find(({ type }) => type === 'pull_request')?.parameters?.[
      'required_approving_review_count'
    ];
  return (
    found.enforcement === wanted.enforcement &&
    found.target === wanted.target &&
    found.conditions?.ref_name?.include?.join() === wanted.conditions.ref_name.include.join() &&
    types(found.rules ?? []) === types(wanted.rules) &&
    approvals(found.rules ?? []) === approvals(wanted.rules) &&
    wanted.bypass_actors.every((wantedActor) =>
      (found.bypass_actors ?? []).some(
        (actor) =>
          actor.actor_id === wantedActor.actor_id &&
          actor.actor_type === wantedActor.actor_type &&
          actor.bypass_mode === wantedActor.bypass_mode,
      ),
    )
  );
}

/** Writes the chain of commits up to `count`, as far as this run has not, and returns the last SHA. */
async function writeHistory(
  run: Run,
  repo: RepoBlueprint,
  fullName: string,
  count: number,
): Promise<string> {
  const { client } = run;
  const written = run.history.get(fullName) ?? [];
  run.history.set(fullName, written);
  const chain = resolveHistory(repo);
  for (let index = written.length; index < count; index += 1) {
    const commit = chain[index]!;
    const blobs: Record<string, string> = {};
    for (const [path, text] of Object.entries(commit.files)) {
      const key = `${fullName}:${blobSha(text)}`;
      blobs[path] = blobSha(text);
      if (run.blobs.has(key)) continue;
      blobs[path] = await createBlob(client, { repo: fullName, content: text });
      run.blobs.add(key);
    }
    const tree = await createTree(client, { repo: fullName, blobs });
    // The SHA GitHub answers with is the one the next commit builds on.
    const sha = await createCommit(client, {
      repo: fullName,
      tree,
      parents: index === 0 ? [] : [written[index - 1]!],
      message: commit.message,
      author: commit.author,
      committer: commit.author,
    });
    written.push(sha);
  }
  return written[count - 1]!;
}

/** Points a branch at a commit. `main` is protected, so an admin's bypass may need a hand. */
async function pointBranch(run: Run, fullName: string, branch: string, sha: string): Promise<void> {
  const { client } = run;
  try {
    await setBranch(client, { repo: fullName, branch, sha });
  } catch (error) {
    const refused = error instanceof GitHubApiError && [403, 422].includes(error.status ?? 0);
    if (!refused || branch !== 'main') throw error;
    const ruleset = await findRuleset(client, { repo: fullName, name: RULESET_NAME });
    if (!ruleset || ruleset.enforcement === 'disabled') throw error;
    // Back on afterwards, whatever happens.
    await updateRuleset(client, {
      repo: fullName,
      id: ruleset.id,
      spec: { enforcement: 'disabled' },
    });
    let failure: unknown;
    try {
      await setBranch(client, { repo: fullName, branch, sha });
    } catch (error) {
      failure = error;
    }
    // Back on whatever happened above, and loudly when that fails.
    try {
      await updateRuleset(client, {
        repo: fullName,
        id: ruleset.id,
        spec: { enforcement: ruleset.enforcement },
      });
    } catch (restoreError) {
      const reason = restoreError instanceof Error ? restoreError.message : String(restoreError);
      throw new Error(
        `The "${RULESET_NAME}" ruleset of ${fullName} was turned off to rewind main and could ` +
          `NOT be turned back on (${reason}). main is unprotected until you set its enforcement ` +
          `to "${ruleset.enforcement}" at https://github.com/${fullName}/settings/rules/${ruleset.id}` +
          ', or run the command again.',
        { cause: restoreError },
      );
    }
    if (failure) throw failure;
  }
}

const NOT_YET_MERGEABLE = 405;
const MERGE_ATTEMPTS = 6;

async function seedPull(
  run: Run,
  repo: RepoBlueprint,
  fullName: string,
  seed: SeedBlueprint,
): Promise<void> {
  const { client } = run;
  const baseSha = await getBranchSha(client, { repo: fullName, branch: seed.base });
  const baseTree = await getCommitTree(client, { repo: fullName, sha: baseSha });
  // Built on the base branch as it is, so that nothing else on it is undone.
  const blobs: Record<string, string> = {};
  for (const [path, content] of Object.entries(seed.files)) {
    blobs[path] = await createBlob(client, { repo: fullName, content });
  }
  const tree = await createTree(client, {
    repo: fullName,
    blobs,
    ...(baseTree ? { baseTree } : {}),
  });
  const { author } = seedCommit(repo, seed);
  const sha = await createCommit(client, {
    repo: fullName,
    tree,
    parents: [baseSha],
    message: seed.message,
    author,
    committer: author,
  });
  await pointBranch(run, fullName, seed.branch, sha);

  const open = (await findPullsByBranch(client, { repo: fullName, branch: seed.branch })).find(
    ({ open }) => open,
  );
  const pull =
    open ??
    (await createPull(client, {
      repo: fullName,
      head: seed.branch,
      base: seed.base,
      title: seed.title,
      body: seed.body,
    }));

  for (let attempt = 1; ; attempt += 1) {
    try {
      await mergePull(client, { repo: fullName, number: pull.number });
      break;
    } catch (error) {
      // GitHub works out whether a new pull request can merge a moment after it is opened.
      const early = error instanceof GitHubApiError && error.status === NOT_YET_MERGEABLE;
      if (!early || attempt === MERGE_ATTEMPTS) throw error;
      await run.sleep(1000);
    }
  }
  await deleteBranch(client, fullName, seed.branch);
  run.seeded.set(`${fullName}#${seed.branch}`, pull);
}

function repoSteps(run: Run, state: RepoState, reset: boolean): SandboxStep[] {
  const { client, blueprint } = run;
  const { org } = blueprint;
  const repo = state.blueprint;
  const { name, defaultBranch } = repo;
  const fullName = state.fullName;
  const exists = state.summary !== undefined;
  const steps: SandboxStep[] = [];

  if (!exists) {
    steps.push(
      step('create', `repo ${name}`, async () => {
        await createPublicRepo(client, { org, name, description: repo.description });
        // In the same step: a repo left without the topic would be refused as foreign next run.
        await ensureTopics(client, { repo: fullName, topics: repo.topics });
      }),
    );
  }

  if (exists && repo.topics.some((topic) => !state.topics.includes(topic))) {
    steps.push(
      step('set', `topics on ${name}`, async () => {
        await ensureTopics(client, { repo: fullName, topics: repo.topics });
      }),
    );
  }

  if (reset && exists) {
    for (const number of state.openPulls) {
      steps.push(
        step('close', `pull request #${number} of ${name}`, () =>
          closePull(client, { repo: fullName, number }),
        ),
      );
    }
    for (const number of state.openIssues) {
      steps.push(
        step('close', `issue #${number} of ${name}`, () =>
          closeIssueAsNotPlanned(client, { repo: fullName, number }),
        ),
      );
    }
    for (const tag of state.tags) {
      steps.push(step('delete', `tag ${tag} of ${name}`, () => deleteTag(client, fullName, tag)));
    }
  }

  for (const [branch, count] of Object.entries(repo.branches)) {
    const present = state.branches.some((existing) => existing.name === branch);
    const status = state.branchStatus[branch];
    const missing = !exists || !present;
    const head = state.branches.find((existing) => existing.name === branch)?.sha;
    // A reset wants the seeded commits themselves, not just the same files.
    const offBase = status !== 'base' || head !== branchBase(repo, branch).sha;
    if (!missing && !(reset && offBase)) continue;
    const apply = async () => {
      const sha = await writeHistory(run, repo, fullName, count);
      await pointBranch(run, fullName, branch, sha);
    };
    steps.push(
      missing
        ? step('create', `branch ${branch} of ${name}`, apply)
        : step('rewind', `branch ${branch} of ${name} to the seeded history`, apply),
    );
  }

  if (!exists || state.summary?.defaultBranch !== defaultBranch) {
    steps.push(
      step('set', `default branch of ${name} to ${defaultBranch}`, async () => {
        const current = await getRepoSummary(client, fullName);
        if (current?.defaultBranch === defaultBranch) return;
        await setDefaultBranch(client, { repo: fullName, branch: defaultBranch });
        // The branch auto-init made, when it is not one of ours.
        if (!exists && current && !(current.defaultBranch in repo.branches)) {
          await deleteBranch(client, fullName, current.defaultBranch);
        }
      }),
    );
  }

  if (reset && exists) {
    for (const { name: branch } of state.branches) {
      if (branch in repo.branches) continue;
      steps.push(
        step('delete', `branch ${branch} of ${name}`, () => deleteBranch(client, fullName, branch)),
      );
    }
  }

  for (const environment of repo.environments) {
    if (exists && state.environments.includes(environment)) continue;
    steps.push(
      step('create', `environment ${environment} on ${name}`, async () => {
        if ((await listEnvironments(client, fullName)).includes(environment)) return;
        await createEnvironment(client, { repo: fullName, name: environment });
      }),
    );
  }

  if (repo.protectMain) {
    const wanted = rulesetSpec();
    if (!state.ruleset) {
      steps.push(
        step('create', `ruleset on ${name}`, () =>
          createRuleset(client, { repo: fullName, spec: wanted }),
        ),
      );
    } else if (!rulesetMatches(state.ruleset, wanted)) {
      const { id } = state.ruleset;
      steps.push(
        step('update', `ruleset on ${name}`, () =>
          updateRuleset(client, { repo: fullName, id, spec: wanted }),
        ),
      );
    }
  }

  const permissions = state.workflowPermissions;
  if (!permissions || !sameWorkflowPermissions(permissions, WRITE_AND_APPROVE)) {
    steps.push(
      step(
        'set',
        `workflow permissions of ${name} to write and approve pull requests`,
        async () => {
          const current = await getRepoWorkflowPermissions(client, fullName);
          if (sameWorkflowPermissions(current, WRITE_AND_APPROVE)) return;
          await setRepoWorkflowPermissions(client, fullName, WRITE_AND_APPROVE);
        },
      ),
    );
  }

  return steps;
}

const sameNames = (a: string[], b: string[]) =>
  a.length === b.length && a.every((n, i) => n === b[i]);

/** The Project's own steps, and the steps that put the seeded pull requests on it. */
function projectSteps(
  run: Run,
  state: SandboxState,
  seedsNeeded: Set<string>,
  reset: boolean,
): { setup: SandboxStep[]; items: SandboxStep[] } {
  const { client, blueprint } = run;
  const { project: wanted } = blueprint;
  const setup: SandboxStep[] = [];
  const items: SandboxStep[] = [];
  const existing = run.project;

  if (!existing) {
    setup.push(
      step('create', `Project "${wanted.title}"`, async () => {
        run.project = await createOrgProject(client, {
          orgId: state.projects.orgId,
          title: wanted.title,
          statusField: wanted.statusField,
        });
      }),
    );
  }

  const optionNames = existing?.statusField?.options.map(({ name }) => name) ?? [];
  // New options get new IDs, which clears the Status of every item.
  const optionsChange = !existing || !sameNames(optionNames, wanted.statusOptions);
  // Only items of the sandbox's own repos: anything else someone put on the board stays.
  const ours = new Set(state.repos.map(({ fullName }) => fullName.toLowerCase()));
  const old = (existing?.items ?? []).filter(({ repo }) => repo && ours.has(repo.toLowerCase()));
  if (reset && existing && old.length) {
    const { id: projectId } = existing;
    setup.push(
      step('delete', `${old.length} item(s) from the Project`, async () => {
        for (const { id } of old) await deleteProjectItem(client, { projectId, itemId: id });
      }),
    );
  }
  if (optionsChange) {
    setup.push(
      step(
        'set',
        `Status options of the Project to ${wanted.statusOptions.join(', ')}`,
        async () => {
          const field = run.project?.statusField;
          if (!field) {
            return {
              warning: 'The Project has no Status field, so its options were left as they are.',
            };
          }
          try {
            field.options = await setStatusOptions(client, {
              fieldId: field.id,
              names: wanted.statusOptions,
            });
          } catch (error) {
            const reason = error instanceof Error ? error.message : String(error);
            return {
              warning:
                `Could not set the Status options of the Project (${reason}). ` +
                `Add ${wanted.statusOptions.join(', ')} by hand in its settings.`,
            };
          }
        },
      ),
    );
  }

  for (const { blueprint: repo, fullName } of state.repos) {
    if (existing?.repos.some((name) => name.toLowerCase() === fullName.toLowerCase())) continue;
    setup.push(
      step('link', `${repo.name} to the Project`, async () => {
        const summary = await getRepoSummary(client, fullName);
        if (!summary || !run.project) throw new Error(`Cannot link ${fullName}: it does not exist`);
        await linkRepoToProject(client, { projectId: run.project.id, repoNodeId: summary.nodeId });
      }),
    );
  }

  for (const { blueprint: repo, fullName, seededPulls } of state.repos) {
    for (const seed of repo.seeds) {
      const key = `${fullName}#${seed.branch}`;
      const earlier = seededPulls[seed.branch];
      const onBoard =
        !reset &&
        !optionsChange &&
        existing?.items.some(
          ({ contentId, status }) =>
            contentId === earlier?.nodeId && status === wanted.seededStatus,
        );
      // Pulled in by a seed of this run, or merged by an earlier run that never got it on.
      if (!seedsNeeded.has(key) && !(earlier?.merged && !onBoard)) continue;
      items.push(
        step(
          'add',
          `${seed.branch} of ${repo.name} to the Project as ${wanted.seededStatus}`,
          async () => {
            const pull = run.seeded.get(key) ?? earlier;
            if (!run.project || !pull) throw new Error(`Cannot add ${key}: it has no pull request`);
            const field = run.project.statusField;
            const option = field?.options.find(({ name }) => name === wanted.seededStatus);
            await addToProject(client, {
              projectId: run.project.id,
              contentId: pull.nodeId,
              ...(field && option ? { status: { fieldId: field.id, optionId: option.id } } : {}),
            });
            if (!option) {
              return {
                warning: `${seed.branch} has no Status: the Project has no "${wanted.seededStatus}" option.`,
              };
            }
          },
        ),
      );
    }
  }
  return { setup, items };
}

function movedNotes(state: SandboxState): string[] {
  const notes: string[] = [];
  for (const { blueprint, branchStatus } of state.repos) {
    for (const [branch, status] of Object.entries(branchStatus)) {
      if (status !== 'moved') continue;
      notes.push(
        `${blueprint.name}: ${branch} has moved on from the seeded history, so it was left alone. ` +
          'Run with --reset to put the sandbox back to the seeded scenario.',
      );
    }
  }
  return notes;
}

function buildPlan(
  client: GitHubClient,
  blueprint: SandboxBlueprint,
  state: SandboxState,
  reset: boolean,
  sleep?: PlanOptions['sleep'],
): SandboxPlan {
  const { org, owner } = blueprint;
  const run: Run = {
    client,
    blueprint,
    project: state.projects.projects.find(({ title }) => title === blueprint.project.title),
    history: new Map(),
    blobs: new Set(),
    seeded: new Map(),
    sleep: sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms))),
  };

  // A reset rewinds every branch, so every seed is needed again after it.
  const seedsNeeded = new Set<string>();
  for (const repo of state.repos) {
    for (const seed of repo.blueprint.seeds) {
      // Without --reset, a branch that has moved on is left alone: movedNotes says so.
      const moved = repo.branchStatus[seed.base] === 'moved';
      if (reset || !repo.summary || (repo.seedNeeded[seed.branch] && !moved)) {
        seedsNeeded.add(`${repo.fullName}#${seed.branch}`);
      }
    }
  }

  const steps: SandboxStep[] = [];
  if (!sameWorkflowPermissions(state.orgWorkflowPermissions, WRITE_AND_APPROVE)) {
    steps.push(
      step('set', `workflow permissions of ${org} to write and approve pull requests`, async () => {
        const current = await getOrgWorkflowPermissions(client, org);
        if (sameWorkflowPermissions(current, WRITE_AND_APPROVE)) return;
        await setOrgWorkflowPermissions(client, org, WRITE_AND_APPROVE);
      }),
    );
  }
  for (const repo of state.repos) steps.push(...repoSteps(run, repo, reset));
  const project = projectSteps(run, state, seedsNeeded, reset);
  steps.push(...project.setup);
  for (const repo of state.repos) {
    for (const seed of repo.blueprint.seeds) {
      if (!seedsNeeded.has(`${repo.fullName}#${seed.branch}`)) continue;
      steps.push(
        step('seed', `pull request ${seed.branch} in ${repo.blueprint.name}`, () =>
          seedPull(run, repo.blueprint, repo.fullName, seed),
        ),
      );
    }
  }
  // After the pull requests they show.
  steps.push(...project.items);

  return {
    org,
    owner,
    reset,
    steps,
    notes: reset ? [] : movedNotes(state),
    links: {
      repos: blueprint.repos.map(({ name }) => ({
        name,
        url: `https://github.com/${org}/${name}`,
      })),
      get project() {
        return run.project?.url ?? `https://github.com/orgs/${org}/projects`;
      },
    },
  };
}

export interface PlanOptions {
  org: string;
  /** The login of the person who owns releases in the sandbox. */
  owner: string;
  reset?: boolean;
  /** Replaces the wait before a merge is tried again, for tests. */
  sleep?: (ms: number) => Promise<void>;
}

/**
 * Reads the organization and plans the writes. Nothing is written.
 *
 * @throws SandboxError when the sandbox cannot be set up in `org`.
 */
export async function planSandbox(
  client: GitHubClient,
  { org, owner, reset = false, sleep }: PlanOptions,
): Promise<SandboxPlan> {
  const blueprint = sandboxBlueprint({ org, owner });
  const state = await readSandbox(client, blueprint);
  return buildPlan(client, blueprint, state, reset, sleep);
}
