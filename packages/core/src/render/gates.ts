/** Builds the release issue's gate sections: every environment's gates and where they stand. */
import type { CentralConfig } from '../config/schema/v1.js';
import type { GateState } from '../gates/evaluate.js';
import { gatesFor, signoffFact, signoffItemId } from '../gates/model.js';
import type { Manifest } from '../state/manifest.js';
import type { GatesView } from './render.js';

type GateView = GatesView['environments'][number]['gates'][number];

const COMMAND_STATUS = { passed: 'passed', waived: 'waived', open: 'failed' } as const;

/**
 * `results` holds the evaluated gates by environment. A command gate without a result shows as
 * not checked yet.
 */
export function buildGatesView(
  config: Pick<CentralConfig, 'environments'>,
  manifest: Manifest,
  results: ReadonlyMap<string, readonly GateState[]> = new Map(),
): GatesView {
  return {
    environments: config.environments.map(({ name }) => ({
      name,
      gates: gatesFor(config, name).map((gate): GateView => {
        const result = results.get(name)?.find((state) => state.id === gate.id);
        if (gate.type === 'signoff') {
          return {
            kind: 'signoff',
            id: gate.id,
            item: signoffItemId(name, gate.id),
            fact: signoffFact(name, manifest),
            approvers: gate.approvers.map((approver) => `@${approver.replace(/^@/, '')}`),
            // A sign-off's own box shows where it stands, except when it was waived.
            ...(result?.status === 'waived' && { waiver: result.summary }),
          };
        }
        return {
          kind: 'command',
          id: gate.id,
          label: gate.label,
          ...(result && { status: COMMAND_STATUS[result.status] }),
          ...(result?.summary !== undefined && { summary: result.summary }),
        };
      }),
    })),
  };
}
