/** Version 1 of `mishka.yml` and `.mishka.yml`. A published contract: change it with care. */
import { z } from 'zod';

const text = z.string().min(1);

/** Lets slash commands name a gate: `/mishka waive cr-approved`. */
const gateId = z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'Must be kebab-case');

/** Seconds. The hook runner applies the default. */
const timeout = z.number().int().positive();

const commandFields = { run: text, label: text, timeout: timeout.optional() };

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

const release = z.strictObject({
  id: text.default('rel/{version}'),
  rc_tags: z.boolean().default(false),
  issue_labels: z.array(text).optional(),
  /** Who runs releases. Only their audit events, and the App bot's, are believed. */
  owners: z.array(login).optional(),
});

const environment = z.strictObject({
  name: text,
  gates: z.array(gate).optional(),
});

const repo = z.strictObject({
  name: text,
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
  });

export const RepoConfigV1 = z.strictObject({
  version: z.literal(1),
  hooks: z
    .strictObject({
      migrations: z.array(text).optional(),
      env_schema: text.optional(),
    })
    .optional(),
  prechecks: z.array(z.strictObject({ type: z.literal('command'), ...commandFields })).optional(),
  /** The central file wins when both set it. */
  deploy: deploy.optional(),
});

export type CentralConfig = z.infer<typeof CentralConfigV1>;
export type RepoConfig = z.infer<typeof RepoConfigV1>;
