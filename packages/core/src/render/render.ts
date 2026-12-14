/**
 * Renders the release issue and its sub-issues. Each issue is a frame, written once, plus
 * Mishka-owned sections. Builders pass data in; the wording lives in `templates/`.
 */
import { createHash } from 'node:crypto';
import Mustache from 'mustache';

import { gatesSectionId } from '../gates/model.js';
import { escapeProse, escapeText, linkDestination } from './inline.js';
import { ID, writeSection } from './sections.js';
import { deploy } from './templates/deploy.js';
import { prechecks } from './templates/prechecks.js';
import { release } from './templates/release.js';
import { testing } from './templates/testing.js';

export interface ReleaseView {
  version: string;
  releaseId: string;
  environments: string[];
  /** Issue numbers, absent until the sub-issues exist. */
  subIssues: { prechecks?: number; deploy?: number; testing?: number };
  repos: {
    name: string;
    fullName: string;
    sha: string;
    status: 'changed' | 'unchanged';
    compareUrl?: string;
  }[];
  gates: GatesView;
  /** Absent until a shipped SHA is found missing from its source branch. */
  backmerge?: { items: (CheckboxItem & { text: string })[] };
}

/** Where each environment's gates stand. `buildGatesView` makes it. */
export interface GatesView {
  environments: {
    name: string;
    gates: (
      | {
          kind: 'signoff';
          id: string;
          /** Why a release owner waived it, when one did. */
          waiver?: string;
          /** The checkbox item's ID. */
          item: string;
          fact: string;
          approvers: string[];
        }
      | {
          kind: 'command';
          id: string;
          label: string;
          /** Absent until the gate has been checked. */
          status?: 'passed' | 'failed' | 'waived';
          summary?: string;
        }
    )[];
  }[];
}

/** What a checkbox stands for, so that a person's tick can survive a re-render. */
export interface CheckboxItem {
  /** Stable across renders, such as `precheck:api:migrations`. Follows the section ID grammar. */
  id: string;
  /** A tick is kept for as long as this string stays the same. Only its fingerprint is shown. */
  fact: string;
}

export interface PrechecksView {
  repos: {
    name: string;
    /** The manifest SHA the section is about, kept in a hidden marker. */
    sha?: string;
    /** Only a manual item has a checkbox. */
    items: ({
      label: string;
      summary: string;
      /** https only. The label links to it. */
      url?: string;
    } & (({ status: 'manual' } & CheckboxItem) | { status: 'pass' | 'fail' | 'warn' }))[];
  }[];
}

export interface DeployView {
  environments: {
    name: string;
    /** Set for environments after the release's current one, which show no checklist yet. */
    locked: boolean;
    steps: {
      number: number;
      repos: ({
        name: string;
        workflowUrl?: string;
        /** The workflow's file name, absent when the repo has no deploy workflow. */
        workflow?: string;
        /** What to run the workflow with, in config order. */
        inputs?: { name: string; value: string }[];
        /** What is wrong with what was deployed, shown after the item. */
        warning?: string;
      } & (
        | ({
            skipped: false;
            /** Mishka saw the deploy succeed. It never unticks a box a person ticked. */
            ticked?: boolean;
          } & CheckboxItem)
        | { skipped: true }
      ))[];
    }[];
  }[];
}

export interface TestingView {
  repos: {
    name: string;
    /** The manifest SHA the section is about, kept in a hidden marker. */
    sha?: string;
    note?: string;
    /** Said after the list, when it does not hold every pull request. */
    more?: string;
    /** https only. Follows `more`, as a link. */
    moreUrl?: string;
    prs: ({
      number: number;
      title: string;
      author: string;
      url: string;
      /** Set when it merged after the release was opened. Not part of the fact. */
      midRelease?: boolean;
    } & CheckboxItem)[];
  }[];
}

export interface IssueViews {
  release: ReleaseView;
  prechecks: PrechecksView;
  deploy: DeployView;
  testing: TestingView;
}

export type IssueKind = keyof IssueViews;

export interface RenderedSection {
  id: string;
  content: string;
}

const RESULTS = { pass: 'Pass', fail: 'Fail', warn: 'Warning', manual: 'Manual' };

const ITEM_ID = new RegExp(`^${ID}$`);

/** The first line of a Prechecks or Testing section, as their templates write it. */
const SECTION_SHA = /^<!-- mishka:sha ([0-9a-f]{40}) -->/;

/** The manifest SHA a Prechecks or Testing section was written for, when it says. */
export const sectionSha = (content: string) => SECTION_SHA.exec(content)?.[1];

/** The view with each repo's section marked with its manifest SHA. */
export function withShas<View extends { repos: { name: string }[] }>(
  view: View,
  manifest: { repos: Record<string, { sha: string }> },
): View {
  return {
    ...view,
    repos: view.repos.map((repo) => ({ ...repo, sha: manifest.repos[repo.name]!.sha })),
  };
}

/** How a fact appears in an item's marker. */
export const fingerprintOf = (fact: string) =>
  createHash('sha256').update(fact).digest('hex').slice(0, 12);

/** A link destination. Only https is linked. */
class LinkTarget {
  readonly #url: string;

  constructor(url: string) {
    if (!url.startsWith('https://')) throw new Error(`Invalid item URL "${url}"`);
    this.#url = linkDestination(url);
  }

  toString(): string {
    // GitHub decodes entities in a destination, so the link still points where it did.
    return this.#url.replaceAll('&', '&amp;').replaceAll('|', '&#124;');
  }
}

const linkTo = (url: string | undefined) => (url === undefined ? undefined : new LinkTarget(url));

/** The item with what its marker shows. An ID the reader cannot match would lose ticks. */
function marked<Item extends CheckboxItem>(item: Item): Item & { fingerprint: string } {
  if (!ITEM_ID.test(item.id)) throw new Error(`Invalid item ID "${item.id}"`);
  return { ...item, fingerprint: fingerprintOf(item.fact) };
}

interface Layout<View> {
  frame: string;
  /** Each section's ID, template and template data, in order. */
  sections(view: View): { id: string; template: string; data: object }[];
}

const layouts: { [Kind in IssueKind]: Layout<IssueViews[Kind]> } = {
  release: {
    frame: release.frame,
    sections: ({ version, releaseId, environments, subIssues, repos, gates, backmerge }) => [
      {
        id: 'release:summary',
        template: release.summary,
        data: { version, releaseId, environments: environments.join(' → '), ...subIssues },
      },
      {
        id: 'release:repos',
        template: release.repos,
        data: {
          repos: repos.map((repo) => ({
            ...repo,
            compareUrl: linkTo(repo.compareUrl),
            shortSha: repo.sha.slice(0, 7),
          })),
        },
      },
      ...gates.environments.map(({ name, gates }) => ({
        id: gatesSectionId(name),
        template: release.gates,
        data: {
          name,
          gates: gates.map((gate) =>
            gate.kind === 'signoff'
              ? {
                  signoff: true,
                  waiver: gate.waiver,
                  ...marked({ id: gate.item, fact: gate.fact }),
                  // `lead` is what joins an approver to the one before.
                  approvers: gate.approvers.map((login, index) => ({
                    lead: index === 0 ? '' : ' or ',
                    login,
                  })),
                }
              : {
                  signoff: false,
                  label: gate.label,
                  outcome: gate.status ?? 'not checked yet',
                  summary: gate.summary,
                },
          ),
        },
      })),
      ...(backmerge
        ? [
            {
              id: 'release:backmerge',
              template: release.backmerge,
              data: {
                items: backmerge.items.map((item) => ({
                  ...marked(item),
                  text: prose(item.text),
                })),
              },
            },
          ]
        : []),
    ],
  },
  prechecks: {
    frame: prechecks.frame,
    sections: ({ repos }) =>
      repos.map(({ name, sha, items }) => ({
        id: `precheck:${name}`,
        template: prechecks.repo,
        data: {
          name,
          sha,
          items: items.map((item) => ({
            ...(item.status === 'manual' ? marked(item) : item),
            url: linkTo(item.url),
            summary: prose(item.summary),
            manual: item.status === 'manual',
            result: RESULTS[item.status],
          })),
        },
      })),
  },
  deploy: {
    frame: deploy.frame,
    sections: ({ environments }) =>
      environments.map(({ name, locked, steps }, index) => ({
        id: `deploy:${name}`,
        template: deploy.environment,
        data: {
          name,
          locked,
          previous: environments[index - 1]?.name,
          steps: steps.map(({ number, repos }) => ({
            number,
            parallel: repos.length > 1,
            repos: repos.map((repo) => ({
              ...(repo.skipped ? repo : marked(repo)),
              workflowUrl: linkTo(repo.workflowUrl),
              warning: prose(repo.warning),
              workflow: repo.workflow && new CodeSpan(repo.workflow),
              // `lead` is what joins an input to the text before it.
              inputs: repo.inputs?.map(({ name, value }, index) => ({
                lead: index === 0 ? ' with' : ',',
                input: new CodeSpan(`${name}: ${value}`),
              })),
            })),
          })),
        },
      })),
  },
  testing: {
    frame: testing.frame,
    sections: ({ repos }) =>
      repos.map((repo) => ({
        id: `testing:${repo.name}`,
        template: testing.repo,
        data: {
          ...repo,
          note: prose(repo.note),
          moreUrl: linkTo(repo.moreUrl),
          prs: repo.prs.map((pr) => ({ ...marked(pr), url: linkTo(pr.url) })),
        },
      })),
  },
};

const joinLines = (value: string) => value.replace(/\s*[\r\n]+\s*/g, ' ');

/** A value on one line, so that it cannot start a line of its own in the issue. */
function oneLine(value: unknown): unknown {
  if (typeof value === 'function') return undefined;
  return typeof value === 'string' ? joinLines(value) : value;
}

/**
 * A value to show exactly as it is, such as something to copy. GitHub decodes no entity in a
 * code span and links or mentions nothing from one, so `escapeMarkdown` leaves it alone.
 */
class CodeSpan {
  readonly #text: string;

  constructor(text: string) {
    this.#text = joinLines(text);
  }

  /** The text between backtick fences that nothing inside it can close (CommonMark). */
  toString(): string {
    const runs = this.#text.match(/`+/g) ?? [];
    const fence = '`'.repeat(Math.max(0, ...runs.map((run) => run.length)) + 1);
    // Keeps a backtick at either end apart from the fence. GitHub drops these spaces.
    const pad = this.#text.startsWith('`') || this.#text.endsWith('`') ? ' ' : '';
    return `${fence}${pad}${this.#text}${pad}${fence}`;
  }
}

/** A sentence that Mishka wrote, which may hold code spans: see `escapeProse`. */
class Prose {
  readonly #text: string;

  constructor(text: string) {
    this.#text = joinLines(text);
  }

  toString(): string {
    return escapeProse(this.#text);
  }
}

/** Nothing for no text, so that a template's `{{#…}}` stays shut. */
const prose = (text: string | undefined) => (text ? new Prose(text) : undefined);

function hasOwn(value: unknown, key: string): value is Record<string, unknown> {
  return value !== null && value !== undefined && Object.hasOwn(value as object, key);
}

/**
 * Stock Mustache calls a function that a name resolves to, inherited ones such as
 * `constructor` included. This context only reads own data properties and never calls.
 */
class DataContext extends Mustache.Context {
  override push(view: unknown): DataContext {
    return new DataContext(view, this);
  }

  override lookup(name: string): unknown {
    if (name === '.') return oneLine(this.view);

    const keys = name.split('.');
    if (!hasOwn(this.view, keys[0]!)) return this.parent?.lookup(name);
    let value: unknown = this.view;
    for (const key of keys) value = hasOwn(value, key) ? value[key] : undefined;
    return oneLine(value);
  }
}

/**
 * Escapes a value for markdown, so that it shows as written (see `escapeText`): it cannot form
 * a marker, markup, a link or a reference, end a table cell or mention anyone. A value of one
 * of the classes above knows how it is written.
 */
function escapeMarkdown(value: unknown): string {
  if (value instanceof CodeSpan || value instanceof Prose || value instanceof LinkTarget) {
    return value.toString();
  }
  return escapeText(String(value));
}

/**
 * One template with its data. Every `{{value}}` goes through `escapeMarkdown`. `{{{value}}}` is
 * only for what a marker comment holds, which is checked against its grammar and read back raw.
 */
export function renderTemplate(template: string, data: object): string {
  return Mustache.render(template, new DataContext(data), undefined, { escape: escapeMarkdown });
}

/** Each section's content, in order. */
export function renderSections<Kind extends IssueKind>(
  kind: Kind,
  view: IssueViews[Kind],
): RenderedSection[] {
  const layout: Layout<IssueViews[Kind]> = layouts[kind];
  return layout
    .sections(view)
    .map(({ id, template, data }) => ({ id, content: renderTemplate(template, data) }));
}

/** The section IDs in order, for `writeSection` when a later render adds a section. */
export function sectionOrder<Kind extends IssueKind>(kind: Kind, view: IssueViews[Kind]): string[] {
  const layout: Layout<IssueViews[Kind]> = layouts[kind];
  return layout.sections(view).map((section) => section.id);
}

/** The body of a new issue: the frame, then each section between its markers. */
export function renderIssueBody<Kind extends IssueKind>(
  kind: Kind,
  view: IssueViews[Kind],
): string {
  const sections = renderSections(kind, view);
  const order = sections.map((section) => section.id);
  return sections.reduce(
    (body, { id, content }) => writeSection(body, id, content, { order }),
    renderTemplate(layouts[kind].frame, view),
  );
}
