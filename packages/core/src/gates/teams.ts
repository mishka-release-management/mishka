/**
 * Team approvers (`@org/team`). The evaluator is pure, so who is on which team is looked up
 * before it runs, for the people who ticked a sign-off and are not approvers by name.
 */
import { parseTeam, teamMembership, type TeamAnswer } from '../github/adapters/teams.js';
import type { GitHubClient } from '../github/client.js';
import { isTicked, type TickerOf } from './attribution.js';
import { fingerprintOf } from '../render/render.js';
import { readSection } from '../render/sections.js';
import { normalizeLogin } from '../state/events.js';
import type { Manifest } from '../state/manifest.js';
import { gatesFor, gatesSectionId, signoffFact, signoffItemId } from './model.js';
import type { CentralConfig } from '../config/schema/v1.js';

export type { TeamAnswer };

/** What the evaluator asks. `undefined` for a team that was not looked up. */
export type TeamMembers = (team: string, login: string) => TeamAnswer | undefined;

const key = (team: string, login: string) =>
  `${normalizeLogin(team).toLowerCase()}\n${normalizeLogin(login)}`;

export interface ResolveTeamsOptions {
  config: Pick<CentralConfig, 'environments'>;
  environment: string;
  manifest: Manifest;
  body: string;
  tickerOf: TickerOf;
}

/**
 * Looks up, once each, whether the people who ticked the environment's sign-offs are on the
 * teams that approve them. Nobody is asked about when no team is an approver, or a direct
 * approver ticked, so most evaluations make no request.
 */
export async function resolveTeamMembers(
  client: GitHubClient,
  { config, environment, manifest, body, tickerOf }: ResolveTeamsOptions,
): Promise<TeamMembers> {
  const content = readSection(body, gatesSectionId(environment)) ?? '';
  const fingerprint = fingerprintOf(signoffFact(environment, manifest));
  const answers = new Map<string, TeamAnswer>();

  for (const gate of gatesFor(config, environment)) {
    if (gate.type !== 'signoff') continue;
    const item = signoffItemId(environment, gate.id);
    if (!isTicked(content, item, fingerprint)) continue;
    const by = tickerOf(item, fingerprint);
    if (by === undefined) continue;
    if (gate.approvers.some((approver) => normalizeLogin(approver) === normalizeLogin(by))) {
      continue;
    }
    for (const approver of gate.approvers) {
      const team = parseTeam(approver);
      if (!team || answers.has(key(approver, by))) continue;
      answers.set(key(approver, by), await teamMembership(client, team, by));
    }
  }
  return (team, login) => answers.get(key(team, login));
}
