/**
 * An environment's gates as `mishka.yml` lists them, each with a stable ID, and the names a
 * sign-off goes by in the release issue. The renderer and the evaluator share them, so that
 * both mean the same box.
 */
import type { CentralConfig } from '../config/schema/v1.js';
import type { Manifest } from '../state/manifest.js';

type ConfiguredGate = NonNullable<CentralConfig['environments'][number]['gates']>[number];
type WithId<Gate> = Gate extends unknown ? Omit<Gate, 'id'> & { id: string } : never;

/** A configured gate with its ID filled in. */
export type Gate = WithId<ConfiguredGate>;
export type SignoffGate = Extract<Gate, { type: 'signoff' }>;
export type CommandGate = Extract<Gate, { type: 'command' }>;

/** Accents are dropped, not turned into dashes: "Révision" is `revision`. */
const kebab = (text: string) =>
  text
    .normalize('NFKD')
    .replace(/\p{Mn}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

/** The configured `id`, else `signoff`, or a command gate's label in kebab-case. */
export function gateId(gate: ConfiguredGate): string {
  if (gate.id !== undefined) return gate.id;
  if (gate.type === 'signoff') return 'signoff';
  const id = kebab(gate.label);
  if (!id) throw new Error(`Gate "${gate.label}" needs an id: none can be made from its label`);
  return id;
}

const describeGate = (gate: ConfiguredGate) =>
  gate.type === 'signoff'
    ? `the sign-off by ${gate.approvers.join(', ')}`
    : `the command "${gate.label}"`;

/**
 * The environment's gates, in config order.
 *
 * @throws Error when the config has no such environment, so that a misspelt one cannot look
 * like an environment with nothing left to pass, or when two of its gates share an ID.
 */
export function gatesFor(config: Pick<CentralConfig, 'environments'>, environment: string): Gate[] {
  const found = config.environments.find(({ name }) => name === environment);
  if (!found) throw new Error(`Unknown environment "${environment}"`);

  const seen = new Map<string, ConfiguredGate>();
  return (found.gates ?? []).map((gate) => {
    const id = gateId(gate);
    const other = seen.get(id);
    if (other) {
      throw new Error(
        `Two gates in ${environment} have the ID "${id}": ` +
          `${describeGate(other)} and ${describeGate(gate)}`,
      );
    }
    seen.set(id, gate);
    return { ...gate, id };
  });
}

/** The release issue section that holds an environment's gates. */
export const gatesSectionId = (environment: string) => `gates:${environment}`;

/** The checkbox item of a sign-off gate. */
export const signoffItemId = (environment: string, id: string) => `gate:${environment}:${id}`;

/** What a sign-off is for: these SHAs in this environment. A moved SHA unticks the box. */
export const signoffFact = (environment: string, manifest: Manifest) =>
  [environment, ...Object.values(manifest.repos).map(({ sha }) => sha)].join('\n');
