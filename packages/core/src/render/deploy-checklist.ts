/** Builds the Deploy sub-issue's view: the steps of `deploy_order`, once per environment. */
import type { ResolvedConfig, ResolvedRepo } from '../config/loader.js';
import type { Manifest } from '../state/manifest.js';
import type { DeployView } from './render.js';

type DeployRepo = DeployView['environments'][number]['steps'][number]['repos'][number];

/** What the recorded deploy runs say about one item. */
export interface DeployItemState {
  ticked?: boolean;
  warning?: string;
}

function deployRepo(
  repo: ResolvedRepo,
  manifest: Manifest,
  environment: string,
  states: ReadonlyMap<string, DeployItemState>,
): DeployRepo {
  // A repo the manifest does not list counts as changed, so that it gets a checkbox.
  const released = manifest.repos[repo.name];
  const id = `deploy:${environment}:${repo.name}`;
  const { ticked, warning } = states.get(id) ?? {};
  const item =
    released?.status === 'unchanged'
      ? { skipped: true as const, ...(warning !== undefined && { warning }) }
      : {
          skipped: false as const,
          id,
          // A new SHA unticks the box.
          fact: released?.sha ?? '',
          ...(ticked && { ticked }),
          ...(warning !== undefined && { warning }),
        };
  if (!repo.deploy) return { name: repo.name, ...item };

  const { workflow, inputs = {} } = repo.deploy;
  return {
    name: repo.name,
    workflowUrl: `https://github.com/${repo.repo}/actions/workflows/${encodeURIComponent(workflow)}`,
    workflow,
    inputs: Object.entries(inputs).map(([name, value]) => ({
      name,
      value: value.replaceAll('{environment}', () => environment),
    })),
    ...item,
  };
}

/** `states` is keyed by item ID, `deploy:<environment>:<repo>`. */
export function buildDeployView(
  config: ResolvedConfig,
  manifest: Manifest,
  states: ReadonlyMap<string, DeployItemState> = new Map(),
): DeployView {
  const repos = new Map(config.repos.map((repo) => [repo.name, repo]));
  const current = config.environments.findIndex(({ name }) => name === manifest.env);
  return {
    environments: config.environments.map(({ name: environment }, position) => ({
      name: environment,
      locked: current !== -1 && position > current,
      steps: config.deploy_order.map((step, index) => ({
        number: index + 1,
        // The config schema rejects a `deploy_order` name that `repos` does not list.
        repos: [step]
          .flat()
          .map((name) => deployRepo(repos.get(name)!, manifest, environment, states)),
      })),
    })),
  };
}
