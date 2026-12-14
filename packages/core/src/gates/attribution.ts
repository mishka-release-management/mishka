/**
 * Who ticked a box that lets a release go on: a sign-off, or a deploy that only a person can
 * vouch for. GitHub does not record that, but it keeps every saved version of an issue body
 * with its editor. This decides whose tick counts, so anything the history does not show for
 * certain is answered with nobody.
 */
import type { IssueRef } from '../github/adapters/issues.js';
import type { GitHubClient } from '../github/client.js';
import { readItems } from '../render/checkboxes.js';
import { DamagedSectionError, readSection } from '../render/sections.js';
import { gatesSectionId } from './model.js';

/** The section that holds the items of an environment. */
export type SectionOf = (environment: string) => string;

/**
 * The login of who ticked a sign-off item for the fact with this fingerprint, or `undefined`
 * when the box is not ticked for it, or who ticked it cannot be known.
 */
export type TickerOf = (itemId: string, fingerprint: string) => string | undefined;

/**
 * Whether any line ticks the item for this fact. Every line counts, so that a second line with
 * the same ID cannot make a standing tick look new to whoever removes it.
 */
export function isTicked(content: string, itemId: string, fingerprint: string): boolean {
  return content.split(/\r\n|\r|\n/).some((line) => {
    const item = readItems(line).get(itemId);
    return item?.checked === true && item.fingerprint === fingerprint;
  });
}

interface Version {
  editor: { login: string } | null;
  /** The whole body as saved, despite the name. `null` once the revision has been deleted. */
  diff: string | null;
  deletedAt: string | null;
}

interface EditHistory {
  repository: {
    issue: {
      userContentEdits: {
        pageInfo: { hasNextPage: boolean; endCursor: string | null };
        nodes: Version[];
      };
    };
  };
}

const QUERY = `
  query ($owner: String!, $name: String!, $number: Int!, $cursor: String) {
    repository(owner: $owner, name: $name) {
      issue(number: $number) {
        userContentEdits(first: 100, after: $cursor) {
          pageInfo { hasNextPage endCursor }
          nodes { editor { login } diff deletedAt }
        }
      }
    }
  }
`;

/** Every saved version of the body, newest first, the original included. */
async function readVersions(client: GitHubClient, issue: IssueRef): Promise<Version[]> {
  const [owner, name] = issue.repo.split('/');
  const versions: Version[] = [];
  let cursor: string | null = null;
  do {
    const data: EditHistory = await client.graphql<EditHistory>(QUERY, {
      owner,
      name,
      number: issue.number,
      cursor,
    });
    const { nodes, pageInfo } = data.repository.issue.userContentEdits;
    versions.push(...nodes);
    cursor = pageInfo.hasNextPage ? pageInfo.endCursor : null;
  } while (cursor);
  return versions;
}

type State = 'ticked' | 'unticked' | 'unknown';

function stateIn(
  version: Version,
  itemId: string,
  fingerprint: string,
  sectionOf: SectionOf,
): State {
  if (version.deletedAt !== null || version.diff === null) return 'unknown';
  // `gate:<environment>:<gate-id>` or `deploy:<environment>:<repo>`: only the environment's name could hold a colon.
  const environment = itemId.slice(itemId.indexOf(':') + 1, itemId.lastIndexOf(':'));
  let content: string | null;
  try {
    content = readSection(version.diff, sectionOf(environment));
  } catch (error) {
    if (!(error instanceof DamagedSectionError)) throw error;
    return 'unknown';
  }
  return content !== null && isTicked(content, itemId, fingerprint) ? 'ticked' : 'unticked';
}

/**
 * The editor of the version that last turned the box from unticked to ticked. A version that
 * cannot be read ends the search with nobody: skipping it would hand the tick to whoever saved
 * the next one. So does a box ticked in the oldest version, which has no unticked one before
 * it.
 */
function tickerIn(
  versions: Version[],
  itemId: string,
  fingerprint: string,
  sectionOf: SectionOf,
): string | undefined {
  let ticker: string | undefined;
  for (const version of versions) {
    const state = stateIn(version, itemId, fingerprint, sectionOf);
    if (state === 'unknown') return undefined;
    if (state === 'unticked') return ticker;
    ticker = version.editor?.login;
  }
  return undefined;
}

/**
 * Reads the issue's edit history once, then answers from it. `sectionOf` is for an issue whose
 * boxes are not gates.
 */
export async function tickersFromEditHistory(
  client: GitHubClient,
  issue: IssueRef,
  sectionOf: SectionOf = gatesSectionId,
): Promise<TickerOf> {
  const versions = await readVersions(client, issue);
  return (itemId, fingerprint) => tickerIn(versions, itemId, fingerprint, sectionOf);
}
