/**
 * Renders the release issue and its sub-issues. Each issue is a frame, written once, plus
 * Mishka-owned sections. Builders pass data in; the wording lives in `templates/`.
 */
import Mustache from 'mustache';

import { writeSection } from './sections.js';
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
}

export interface PrechecksView {
  repos: {
    name: string;
    items: { label: string; status: 'pass' | 'fail' | 'warn' | 'manual'; summary: string }[];
  }[];
}

export interface DeployView {
  environments: {
    name: string;
    steps: {
      number: number;
      repos: {
        name: string;
        workflowUrl?: string;
        /** The workflow's file name, absent when the repo has no deploy workflow. */
        workflow?: string;
        /** What to run the workflow with, in config order. */
        inputs?: { name: string; value: string }[];
        skipped: boolean;
      }[];
    }[];
  }[];
}

export interface TestingView {
  repos: {
    name: string;
    note?: string;
    prs: { number: number; title: string; author: string; url: string }[];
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

interface Layout<View> {
  frame: string;
  /** Each section's ID, template and template data, in order. */
  sections(view: View): { id: string; template: string; data: object }[];
}

const layouts: { [Kind in IssueKind]: Layout<IssueViews[Kind]> } = {
  release: {
    frame: release.frame,
    sections: ({ version, releaseId, environments, subIssues, repos }) => [
      {
        id: 'release:summary',
        template: release.summary,
        data: { version, releaseId, environments: environments.join(' → '), ...subIssues },
      },
      {
        id: 'release:repos',
        template: release.repos,
        data: { repos: repos.map((repo) => ({ ...repo, shortSha: repo.sha.slice(0, 7) })) },
      },
    ],
  },
  prechecks: {
    frame: prechecks.frame,
    sections: ({ repos }) =>
      repos.map(({ name, items }) => ({
        id: `precheck:${name}`,
        template: prechecks.repo,
        data: {
          name,
          items: items.map((item) => ({
            ...item,
            manual: item.status === 'manual',
            result: RESULTS[item.status],
          })),
        },
      })),
  },
  deploy: {
    frame: deploy.frame,
    sections: ({ environments }) =>
      environments.map(({ name, steps }) => ({
        id: `deploy:${name}`,
        template: deploy.environment,
        data: {
          name,
          steps: steps.map(({ number, repos }) => ({
            label: `Step ${number}${repos.length > 1 ? ' (parallel)' : ''}`,
            repos: repos.map((repo) => ({
              ...repo,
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
      repos.map((repo) => ({ id: `testing:${repo.name}`, template: testing.repo, data: repo })),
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
 * code span and mentions nobody from one, so `escapeMarkdown` leaves it alone.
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

const ENTITIES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '|': '&#124;',
  // A zero-width joiner after the `@` stops GitHub from notifying anyone.
  '@': '@&#8205;',
};

/**
 * Escapes a value for markdown: it cannot form a marker or an HTML tag, end a table cell or
 * mention anyone. A value that is only a URL keeps its `@`, which the joiner would break.
 * A `CodeSpan` is already inert.
 */
function escapeMarkdown(value: unknown): string {
  if (value instanceof CodeSpan) return value.toString();
  const text = String(value);
  const special = /^https?:\/\/\S+$/.test(text) ? /[&<>|]/g : /[&<>|@]/g;
  return text.replace(special, (character) => ENTITIES[character]!);
}

/** One template with its data. Every `{{value}}` goes through `escapeMarkdown`. */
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
