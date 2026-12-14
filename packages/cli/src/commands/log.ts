import {
  AUDIT_EVENT_TYPES,
  eventText,
  findOpenRelease,
  readIssueEvents,
  type AuditEvent,
} from '@mishka/core';
import type { Command } from 'commander';
import type { CliContext } from '../context.js';
import { UsageError } from '../errors.js';
import { requireMetaRepo } from '../meta-repo.js';
import { printableJson, printableLine } from '../output.js';
import type { Execute } from '../program.js';

export interface LogOptions {
  version?: string;
  type: string[];
  json?: boolean;
}

const line = (event: AuditEvent) => `${event.at}  ${event.type}  ${eventText(event)}`;

export async function log(options: LogOptions, context: CliContext): Promise<void> {
  const known: readonly string[] = AUDIT_EVENT_TYPES;
  const unknown = options.type.find((type) => !known.includes(type));
  if (unknown !== undefined) {
    throw new UsageError(`Unknown event type "${unknown}". Valid types: ${known.join(', ')}.`);
  }
  const metaRepo = await requireMetaRepo(context, 'log');

  const client = await context.github();
  const { issue } = await findOpenRelease(
    client,
    metaRepo,
    options.version === undefined ? {} : { version: options.version },
  );
  const all = await readIssueEvents(client, { repo: metaRepo, number: issue.number });
  const events = options.type.length
    ? all.filter((event) => options.type.includes(event.type))
    : all;

  if (options.json) context.output.note(printableJson(events));
  else for (const event of events) context.output.note(printableLine(line(event)));
}

export function registerLog(program: Command, execute: Execute): void {
  program
    .command('log')
    .description("List the open release's audit events, oldest first.")
    .option('--version <version>', 'the release to list, when more than one is open')
    .option(
      '--type <type>',
      'list only events of this type; may be repeated',
      (type: string, types: string[]) => [...types, type],
      [],
    )
    .option('--json', 'print the events as JSON')
    .action((options: LogOptions) => execute((context) => log(options, context)));
}
