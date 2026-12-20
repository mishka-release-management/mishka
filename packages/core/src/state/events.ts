/**
 * Audit events: the append-only comments on a release issue that record every state change.
 * A published contract: change it with care.
 *
 * Each comment is one hidden `<!-- mishka:event {json} -->` header line, then readable prose.
 * There is deliberately nothing here that edits a comment: a correction is a new event.
 */
import { z } from 'zod';
import type { CentralConfig } from '../config/schema/v1.js';
import { publishedJsonSchemas } from '../config/json-schema.js';
import { listComments, type IssueComment, type IssueRef } from '../github/adapters/issues.js';
import type { GitHubClient } from '../github/client.js';
import { escapeProse, escapeText, inline, linkDestination, plainText } from '../render/inline.js';
import { FullSha } from './sha.js';

const text = z.string().min(1);
/** Text that people read, so blank is as good as missing. */
const prose = z.string().regex(/\S/, 'Must not be blank');
const url = z.url({ protocol: /^https?$/ });

/** An event of one type: the fields every event has, plus its own. */
function event<Type extends string, Fields extends z.ZodRawShape>(type: Type, fields: Fields) {
  return z.strictObject({
    v: z.literal(1),
    type: z.literal(type),
    ...fields,
    at: z.iso.datetime({ offset: true }),
    /** Login of who triggered it; in App mode the bot posts, so this records the human. */
    actor: text.optional(),
  });
}

const changedItems = z.array(z.strictObject({ item: text, text }));
/** JSON Schema for a list with something in it. */
const notEmpty = { type: 'array', minItems: 1 };

export const AuditEventV1 = z.discriminatedUnion('type', [
  event('release.opened', {
    version: text,
    release_id: text,
    environments: z.array(text).min(1),
    repos: z.array(text).min(1),
  }),
  event('manifest.revised', {
    rev: z.number().int().positive(),
    repos: z
      .array(
        z.strictObject({
          repo: text,
          /** `null` in rev 1, where there is no earlier SHA. */
          old_sha: FullSha.nullable(),
          new_sha: FullSha,
          compare_url: url.optional(),
        }),
      )
      .min(1),
  }),
  event('precheck.result', {
    repo: text,
    check: text,
    status: z.enum(['pass', 'fail', 'warn', 'manual']),
    summary: prose,
    /** Markdown, shown under the sentence. */
    details: prose.optional(),
  }),
  event('deploy.run', {
    repo: text,
    environment: text,
    run_id: z.number().int().positive(),
    run_url: url,
    sha: FullSha,
    conclusion: text,
  }),
  event('deploy.mismatch', {
    repo: text,
    environment: text,
    deployed_sha: FullSha,
    manifest_sha: FullSha,
  }),
  event('gate.passed', { gate: text, environment: text, reason: prose.optional() }),
  event('gate.waived', { gate: text, environment: text, reason: prose }),
  event('signoff.ignored', { gate: text, environment: text, by: text }),
  event('tag.created', { repo: text, tag: text, sha: FullSha }),
  event('backmerge.required', {
    repo: text,
    /** SHAs missing from the source branch. */
    commits: z.array(FullSha).min(1),
  }),
  event('release.closed', {
    version: text,
    /** The release tag on each changed repo; none when no repo changed. */
    tags: z.array(z.strictObject({ repo: text, tag: text, sha: FullSha })),
  }),
  event('release.cancelled', { version: text, reason: prose }),
  event('checklist.changed', {
    section: text,
    /** Ticked items left unticked because what they check changed. */
    reset: changedItems,
    /** Ticked items that are no longer listed. */
    removed: changedItems,
  })
    .refine(({ reset, removed }) => reset.length + removed.length > 0, 'Must name an item')
    // A refinement does not reach the published schema by itself.
    .meta({ anyOf: [{ properties: { reset: notEmpty } }, { properties: { removed: notEmpty } }] }),
]);

export type AuditEvent = z.infer<typeof AuditEventV1>;

/** A comment that starts like an audit event but cannot be read as one. */
export class AuditEventCorruptError extends Error {
  override readonly name = 'AuditEventCorruptError';
  readonly url: string;

  constructor(url: string, reason: string) {
    super(`Damaged audit event header in ${url}: ${reason}`);
    this.url = url;
  }
}

const HEADER_START = '<!-- mishka:event ';
const HEADER_END = ' -->';

/** Escaping `<` and `>` keeps free text from ending the HTML comment early. */
const header = (value: AuditEvent) =>
  HEADER_START +
  JSON.stringify(value).replaceAll('<', '\\u003c').replaceAll('>', '\\u003e') +
  HEADER_END;

const shortSha = (sha: string) => `\`${sha.slice(0, 7)}\``;

const list = (items: string[]) =>
  items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;

/** Ends free text with a full stop unless it brought its own punctuation. */
const sentence = (value: string) => (/[.!?]$/.test(value) ? value : `${value}.`);

const PRECHECK_OUTCOME = {
  pass: 'passed',
  fail: 'failed',
  warn: 'raised a warning',
  manual: 'needs a manual check',
};

/** GitHub's workflow run conclusions; any other is shown as it came. */
const RUN_OUTCOME: Record<string, string> = {
  success: 'succeeded',
  failure: 'failed',
  cancelled: 'was cancelled',
  timed_out: 'timed out',
  skipped: 'was skipped',
};

type Prose = {
  [Type in AuditEvent['type']]: (event: Extract<AuditEvent, { type: Type }>) => string;
};

const PROSE: Prose = {
  'release.opened': ({ version, repos, environments }) =>
    `Release **${version}** opened for ${list(repos)}, going through ${list(environments)}.`,
  'release.closed': ({ version, tags }) => {
    const tagged = tags.map(({ repo, tag, sha }) => `**${repo}** ${shortSha(sha)} as \`${tag}\``);
    const what = tagged.length ? `Tagged ${list(tagged)}.` : 'No repo changed, so none is tagged.';
    return `Release **${version}** closed. ${what}`;
  },
  'release.cancelled': ({ version, reason }) =>
    `Release **${version}** cancelled: ${sentence(reason)}`,
  'manifest.revised': ({ rev, repos }) => {
    const changes = repos.map(({ repo, old_sha, new_sha, compare_url }) => {
      const shas = old_sha
        ? `${shortSha(old_sha)} → ${shortSha(new_sha)}`
        : `at ${shortSha(new_sha)}`;
      return `**${repo}** ${shas}${compare_url ? ` ([compare](${compare_url}))` : ''}`;
    });
    return `Manifest revision ${rev}: ${list(changes)}.`;
  },
  'precheck.result': ({ repo, check, status, summary }) =>
    `Precheck **${check}** for **${repo}** ${PRECHECK_OUTCOME[status]}: ${sentence(summary)}`,
  'deploy.run': ({ repo, environment, run_id, run_url, sha, conclusion }) => {
    const action = conclusion === 'success' ? 'deployed' : 'deploy of';
    const outcome = RUN_OUTCOME[conclusion] ?? `concluded \`${conclusion}\``;
    return `**${repo}** ${action} ${shortSha(sha)} to ${environment}: [run ${run_id}](${run_url}) ${outcome}.`;
  },
  'deploy.mismatch': ({ repo, environment, deployed_sha, manifest_sha }) =>
    `**${repo}** has ${shortSha(deployed_sha)} deployed in ${environment}, but the manifest has ${shortSha(manifest_sha)}.`,
  'gate.passed': ({ gate, environment, reason }) =>
    `Gate **${gate}** passed in ${environment}${reason ? `: ${sentence(reason)}` : '.'}`,
  'gate.waived': ({ gate, environment, reason, actor }) => {
    const waived = actor
      ? `@${actor} waived gate **${gate}** in ${environment}`
      : `Gate **${gate}** was waived in ${environment}`;
    return `${waived}: ${sentence(reason)}`;
  },
  'signoff.ignored': ({ gate, environment, by }) =>
    // The zero-width joiner stops the `@` from notifying.
    `@&#8205;${by} ticked the **${gate}** box for ${environment}, but is not an approver; the gate stays open.`,
  'tag.created': ({ repo, tag, sha }) => `Tagged **${repo}** ${shortSha(sha)} as \`${tag}\`.`,
  'checklist.changed': ({ section, reset, removed }) => {
    const ticked = (count: number) =>
      count === 1 ? '1 ticked item was' : `${count} ticked items were`;
    const named = (items: { text: string }[]) =>
      sentence(items.map((item) => item.text).join('; '));
    const sentences: string[] = [];
    if (reset.length) {
      const checks = reset.length === 1 ? 'it checks' : 'they check';
      sentences.push(
        `${ticked(reset.length)} reset because what ${checks} changed: ${named(reset)}`,
      );
    }
    if (removed.length) sentences.push(`${ticked(removed.length)} removed: ${named(removed)}`);
    return `In **${section}**, ${sentences.join(' ')}`;
  },
  'backmerge.required': ({ repo, commits }) => {
    const missing = commits.length === 1 ? '1 commit is' : `${commits.length} commits are`;
    return `**${repo}** needs a backmerge: ${missing} missing from the source branch.`;
  },
};

/** A URL, which is kept whole, or an `@`. */
const URL_OR_AT = /(https?:\/\/[^\s<>`"]+)|@/g;

/** A zero-width joiner after an `@` stops GitHub from notifying anyone. */
const noMentions = (value: string) =>
  value.replace(URL_OR_AT, (_, url: string | undefined) => url ?? '@&#8205;');

/** How the prose takes each field. A field not listed is plain text. */
const FIELDS: Record<string, (value: string) => string> = {
  run_url: linkDestination,
  compare_url: linkDestination,
  // Shown in a code span, which mentions nobody and would show an escape as text.
  tag: inline,
  conclusion: inline,
  // Raw, as it was recorded: its backslashes are only backslashes.
  summary: (value) => escapeProse(value.replace(/\\/g, '\\\\')),
  // A checklist item's line as the issue body holds it: markdown, and escaped already. A `<`
  // that is not escaped must not open a tag or a comment.
  text: (value) =>
    noMentions(
      value.replace(/(\\*)</g, (found, slashes: string) =>
        slashes.length % 2 ? found : `${slashes}&lt;`,
      ),
    ),
};

function describe(value: AuditEvent): string {
  const safe = JSON.parse(JSON.stringify(value), (key, field: unknown) => {
    if (typeof field !== 'string') return field;
    const flat = field.replace(/\s+/g, ' ').trim();
    return Object.hasOwn(FIELDS, key) ? FIELDS[key]!(flat) : escapeText(flat);
  }) as AuditEvent;
  return (PROSE[safe.type] as (event: AuditEvent) => string)(safe);
}

/** Every event type, for checking a type someone typed. */
export const AUDIT_EVENT_TYPES = Object.keys(PROSE) as AuditEvent['type'][];

/** An event's readable prose as plain text, with its markdown emphasis and links reduced. */
export function eventText(event: AuditEvent): string {
  return plainText(describe(AuditEventV1.parse(event)));
}

/** GitHub rejects a comment over 65,536 characters. */
const MAX_COMMENT = 65_000;
/** How much room a hook's words may take in the header, where they are repeated. */
const MAX_DETAILS = 20_000;
const MAX_SUMMARY = 5_000;
const CUT = '… (cut)';

/** How long a value is inside the header, where quotes, `<` and control characters grow. */
const headerLength = (value: string) => JSON.stringify(value).replace(/[<>]/g, '\\u003c').length;

/** The longest start of `value` that takes at most `max` characters of the header. */
function cutTo(value: string, max: number): string {
  if (headerLength(value) <= max) return value;
  const cut = (length: number) =>
    // Half of a surrogate pair is not a character.
    value.slice(0, length).replace(/[\uD800-\uDBFF]$/, '') + CUT;
  let fits = 0;
  let over = Math.min(value.length, max);
  while (over - fits > 1) {
    const middle = Math.floor((fits + over) / 2);
    if (headerLength(cut(middle)) <= max) fits = middle;
    else over = middle;
  }
  return cut(fits);
}

/** Markdown from a hook, kept from mentioning anyone or opening a comment that hides text. */
const quietMarkdown = (value: string) =>
  value
    // The joiner itself, not its entity, which a code block would show as text.
    .replace(URL_OR_AT, (_, url: string | undefined) => url ?? '@\u200d')
    .replaceAll('<!--', '<\u200d!--');

/**
 * The body of the comment that records `event`. It always fits GitHub's limit: long words from
 * a hook are cut, with a note, and the header stays whole.
 */
export function renderEventComment(event: AuditEvent): string {
  let value = event;
  let cut = false;
  if (value.type === 'precheck.result') {
    const summary = cutTo(value.summary, MAX_SUMMARY);
    const details = value.details === undefined ? undefined : cutTo(value.details, MAX_DETAILS);
    cut = details !== value.details;
    value = { ...value, summary, ...(details !== undefined && { details }) };
  }
  const valid = AuditEventV1.parse(value);
  const head = header(valid);
  let text = describe(valid);
  if (valid.type === 'precheck.result' && valid.details !== undefined) {
    const note = cut ? '_The details were cut to fit the comment size limit._\n\n' : '';
    text += `\n\n${note}${quietMarkdown(valid.details)}`;
  }
  const comment = `${head}\n${text}`;
  if (comment.length <= MAX_COMMENT) return comment;
  return `${head}\n${text.slice(0, Math.max(0, MAX_COMMENT - head.length - CUT.length - 1))}${CUT}`;
}

/** Whose comments audit events are read from. Anyone can comment, so nobody else is believed. */
export interface EventTrust {
  /** The App's bot login, e.g. "mishka[bot]"; App mode only. */
  bot?: string;
  /** Normalised release owners. */
  owners: readonly string[];
}

/** An audit event with the login of who posted the comment that records it. */
export interface PostedEvent {
  event: AuditEvent;
  author: string;
}

/** A comment that starts like an audit event, by someone who is not trusted to post one. */
export interface IgnoredComment {
  url: string;
  author: string;
  /** Who posted it is not trusted, or it was edited after it was posted. */
  reason: 'untrusted-author' | 'edited';
}

export interface ReadEvents {
  events: PostedEvent[];
  ignored: IgnoredComment[];
}

/** A login as it is compared: GitHub ignores case, and `mishka.yml` may write an `@`. */
export const normalizeLogin = (login: string) => login.replace(/^@/, '').toLowerCase();

/** No login, and GitHub's stand-in for a deleted account: neither is anyone to believe. */
const NOBODY = new Set(['', 'ghost']);

export function isOwner(author: string, { owners }: EventTrust): boolean {
  const login = normalizeLogin(author);
  return !NOBODY.has(login) && owners.some((owner) => normalizeLogin(owner) === login);
}

/** Whether events posted by `author` are believed. */
export function isTrusted(author: string, trust: EventTrust): boolean {
  const login = normalizeLogin(author);
  if (NOBODY.has(login)) return false;
  return (trust.bot !== undefined && normalizeLogin(trust.bot) === login) || isOwner(author, trust);
}

/** The release owners of `config`, and in App mode the App's bot. */
export function trustFrom(
  config: Pick<CentralConfig, 'release'>,
  { bot }: { bot?: string } = {},
): EventTrust {
  // The App's own login wins; `release.bot` lets the CLI trust the same App.
  const trusted = bot ?? config.release.bot;
  return {
    owners: (config.release.owners ?? []).map(normalizeLogin),
    ...(trusted !== undefined && { bot: trusted }),
  };
}

/**
 * The event a comment records, or `null` for a comment that does not start with a header, so a
 * human comment quoting one partway through is not an event.
 * It does not look at the author: `readEvents` does.
 *
 * @throws AuditEventCorruptError when the header it starts with cannot be read.
 */
export function parseEventComment({
  body,
  url,
}: Pick<IssueComment, 'body' | 'url'>): AuditEvent | null {
  if (!body.startsWith(HEADER_START)) return null;
  // GitHub ends lines with CRLF once a comment has been through its web editor.
  const [line = ''] = body.split('\n', 1);
  const first = line.trimEnd();
  if (!first.endsWith(HEADER_END)) {
    throw new AuditEventCorruptError(url, 'the header is not closed on the first line');
  }
  let json: unknown;
  try {
    json = JSON.parse(first.slice(HEADER_START.length, -HEADER_END.length));
  } catch {
    throw new AuditEventCorruptError(url, 'the header is not valid JSON');
  }
  const result = AuditEventV1.safeParse(json);
  if (!result.success) throw new AuditEventCorruptError(url, z.prettifyError(result.error));
  return result.data;
}

/**
 * The events among `comments` that trusted authors posted, in the order given. A comment by
 * anyone else is never parsed, so a forged or damaged header there cannot fail the read; it is
 * listed in `ignored` for the caller to warn about.
 *
 * @throws AuditEventCorruptError when a trusted author's header cannot be read.
 */
export function readEvents(comments: IssueComment[], trust: EventTrust): ReadEvents {
  const events: PostedEvent[] = [];
  const ignored: IgnoredComment[] = [];
  for (const comment of comments) {
    const { author, url, body } = comment;
    if (isTrusted(author, trust)) {
      // An edit could have changed what a trusted author wrote. Mishka appends, never edits.
      if (comment.updatedAt !== comment.createdAt) {
        if (body.startsWith(HEADER_START)) ignored.push({ url, author, reason: 'edited' });
        continue;
      }
      const event = parseEventComment(comment);
      if (event) events.push({ event, author });
    } else if (body.startsWith(HEADER_START)) {
      ignored.push({ url, author, reason: 'untrusted-author' });
    }
  }
  return { events, ignored };
}

/** Every trusted event on the issue, in posting order, and the comments that were ignored. */
export async function readIssueEvents(
  client: GitHubClient,
  issue: IssueRef,
  trust: EventTrust,
): Promise<ReadEvents> {
  return readEvents(await listComments(client, issue), trust);
}

/** The published audit event JSON Schema, keyed by file name under `schemas/`. */
export function auditEventJsonSchemas(): Record<string, string> {
  return publishedJsonSchemas({ 'audit-event.schema.json': AuditEventV1 });
}
