/** Version 1 of `mishka.yml` and `.mishka.yml`. A published contract: change it with care. */
import { z } from 'zod';
import { gateId as effectiveGateId } from '../../gates/model.js';
import { idPart, idPartMessage } from '../../render/sections.js';

const text = z.string().min(1);

/** A name or ID that becomes part of section and item IDs, such as `deploy:<env>:<repo>`. */
const name = z.string().regex(idPart, {
  error: idPartMessage,
  // A kebab-case rule added on top would only repeat the complaint.
  abort: true,
});

const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** Lets slash commands name a gate: `/mishka waive cr-approved`. */
const gateId = name.regex(SLUG, 'Must be kebab-case');

/** Seconds. The hook runner applies the default. */
const timeout = z.number().int().positive();

const commandFields = { run: text, label: text, timeout: timeout.optional() };

/** A command precheck. Only `mishka.yml` can define one: it runs on the release owner's machine. */
const precheck = z.strictObject({
  id: name.regex(SLUG, 'Must be kebab-case'),
  type: z.literal('command'),
  ...commandFields,
  /** Repos it always runs for. Any other repo can opt in by listing `id` in its `.mishka.yml`. */
  repos: z.array(text).optional(),
});

const MOVE_COMMAND =
  "prechecks in .mishka.yml lists precheck IDs; move this command to the meta repo's mishka.yml " +
  'under prechecks and list its id here';

/**
 * A central precheck's ID. Never a command: an entry that is not an ID is rejected without being
 * repeated back.
 */
const precheckId = z
  .string({
    error: ({ input }) => (typeof input === 'object' && input !== null ? MOVE_COMMAND : undefined),
  })
  .regex(SLUG, 'Must be the kebab-case ID of a precheck in mishka.yml');

const signoffGate = z.strictObject({
  type: z.literal('signoff'),
  id: gateId.optional(),
  approvers: z.array(text).min(1),
});

const commandGate = z.strictObject({
  type: z.literal('command'),
  id: gateId.optional(),
  ...commandFields,
});

const gate = z.discriminatedUnion('type', [signoffGate, commandGate], {
  error: 'Gate type must be "signoff" or "command"',
});

const deploy = z.strictObject({
  workflow: text,
  /** `{environment}` is filled in at deploy time. */
  inputs: z.record(z.string(), z.string()).optional(),
});

/** A user's login. Teams and `[bot]` accounts are not logins. */
const login = z
  .string()
  .regex(/^@?[A-Za-z0-9][A-Za-z0-9_-]*$/, 'Must be a GitHub login, such as "@octocat"');

/** The App's bot login, such as "acme-mishka[bot]". */
const botLogin = z
  .string()
  .regex(/^[A-Za-z0-9][A-Za-z0-9_-]*\[bot\]$/, 'Must be a bot login ending in "[bot]"');

const release = z.strictObject({
  id: text.default('rel/{version}'),
  rc_tags: z.boolean().default(false),
  issue_labels: z.array(text).optional(),
  /** Who runs releases. Only their audit events, and the App bot's, are believed. */
  owners: z.array(login).optional(),
  /** The App's bot login, so the CLI believes its events too. */
  bot: botLogin.optional(),
});

const environment = z
  .strictObject({
    name,
    gates: z.array(gate).optional(),
  })
  // Two gates with one effective ID would make every later read of the environment throw.
  .superRefine((env, ctx) => {
    const seen = new Set<string>();
    (env.gates ?? []).forEach((gate, index) => {
      let id: string;
      try {
        id = effectiveGateId(gate);
      } catch (error) {
        ctx.addIssue({
          code: 'custom',
          path: ['gates', index],
          message: error instanceof Error ? error.message : String(error),
        });
        return;
      }
      if (seen.has(id)) {
        ctx.addIssue({
          code: 'custom',
          path: ['gates', index],
          message: `duplicate gate id "${id}"; give one of them an explicit id`,
        });
      }
      seen.add(id);
    });
  });

const repo = z.strictObject({
  name,
  repo: z.string().regex(/^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/, 'Must be "owner/name"'),
  source: text,
  target: text,
  deploy: deploy.optional(),
});

/** A repo name, or a list of repo names that deploy in parallel. */
const deployStep = z.union([text, z.array(text).min(1)], {
  error: 'Must be a repo name or a list of repo names',
});

const testing = z.strictObject({
  include_labels: z.array(text).optional(),
  exclude_labels: z.array(text).optional(),
});

export const CentralConfigV1 = z
  .strictObject({
    version: z.literal(1),
    release: release.prefault({}),
    environments: z.array(environment).min(1),
    repos: z.array(repo).min(1),
    deploy_order: z.array(deployStep).min(1),
    testing: testing.optional(),
    prechecks: z.array(precheck).optional(),
  })
  // Cross-field checks need no network. JSON Schema cannot express them.
  .superRefine((config, ctx) => {
    for (const key of ['environments', 'repos'] as const) {
      const seen = new Set<string>();
      config[key].forEach(({ name }, index) => {
        if (seen.has(name)) {
          ctx.addIssue({
            code: 'custom',
            path: [key, index, 'name'],
            message: `Duplicate name "${name}"`,
          });
        }
        seen.add(name);
      });
    }

    const repos = new Set(config.repos.map(({ name }) => name));
    for (const name of config.deploy_order.flat()) {
      if (!repos.has(name)) {
        ctx.addIssue({
          code: 'custom',
          path: ['deploy_order'],
          message: `"${name}" is not listed in repos`,
        });
      }
    }

    const ids = new Set<string>();
    config.prechecks?.forEach((entry, index) => {
      if (ids.has(entry.id)) {
        ctx.addIssue({
          code: 'custom',
          path: ['prechecks', index, 'id'],
          message: `Duplicate precheck id "${entry.id}"`,
        });
      }
      ids.add(entry.id);
      for (const name of entry.repos ?? []) {
        if (repos.has(name)) continue;
        ctx.addIssue({
          code: 'custom',
          path: ['prechecks', index, 'repos'],
          message: `"${name}" is not listed in repos`,
        });
      }
    });
  });

export const RepoConfigV1 = z.strictObject({
  version: z.literal(1),
  hooks: z
    .strictObject({
      migrations: z.array(text).optional(),
      env_schema: text.optional(),
    })
    .optional(),
  /** IDs of central prechecks to run for this repo. A repo file holds no commands. */
  prechecks: z.array(precheckId).optional(),
  /** The central file wins when both set it. */
  deploy: deploy.optional(),
});

export type CentralConfig = z.infer<typeof CentralConfigV1>;
export type RepoConfig = z.infer<typeof RepoConfigV1>;
