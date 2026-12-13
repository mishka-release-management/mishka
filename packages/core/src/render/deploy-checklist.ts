/** Builds the Deploy sub-issue's view: the steps of `deploy_order`, once per environment. */
import type { ResolvedConfig, ResolvedRepo } from '../config/loader.js';
import type { Manifest } from '../state/manifest.js';
import type { DeployView } from './render.js';

type DeployRepo = DeployView['environments'][number]['steps'][number]['repos'][number];

function deployRepo(repo: ResolvedRepo, manifest: Manifest, environment: string): DeployRepo {
  // A repo the manifest does not list counts as changed, so that it gets a checkbox.
  const skipped = manifest.repos[repo.name]?.status === 'unchanged';
  if (!repo.deploy) return { name: repo.name, skipped };

  const { workflow, inputs = {} } = repo.deploy;
  return {
    name: repo.name,
    workflowUrl: `https://github.com/${repo.repo}/actions/workflows/${encodeURIComponent(workflow)}`,
    workflow,
    inputs: Object.entries(inputs).map(([name, value]) => ({
      name,
      value: value.replaceAll('{environment}', () => environment),
    })),
    skipped,
  };
}

export function buildDeployView(config: ResolvedConfig, manifest: Manifest): DeployView {
  const repos = new Map(config.repos.map((repo) => [repo.name, repo]));
  return {
    environments: config.environments.map(({ name: environment }) => ({
      name: environment,
      steps: config.deploy_order.map((step, index) => ({
        number: index + 1,
        // The config schema rejects a `deploy_order` name that `repos` does not list.
        repos: [step].flat().map((name) => deployRepo(repos.get(name)!, manifest, environment)),
      })),
    })),
  };
}
