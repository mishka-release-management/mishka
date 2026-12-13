import { parse as parseYaml } from 'yaml';
import type { z } from 'zod';
import { ConfigError, toConfigIssues } from './errors.js';
import { CentralConfigV1, RepoConfigV1 } from './schema/v1.js';

/** One entry per supported version. A new version is a new entry, not an edit to an old one. */
const central = { 1: CentralConfigV1 };
const perRepo = { 1: RepoConfigV1 };

function readYaml(text: string, file: string): Record<string, unknown> {
  let data: unknown;
  try {
    data = parseYaml(text);
  } catch (error) {
    throw new ConfigError(file, [
      { path: '', message: `Invalid YAML: ${(error as Error).message}` },
    ]);
  }
  if (typeof data !== 'object' || data === null || Array.isArray(data)) {
    throw new ConfigError(file, [{ path: '', message: 'Expected a map of keys' }]);
  }
  return data as Record<string, unknown>;
}

/** Checks `version` first, so a newer file fails on its version and not on its new keys. */
function parseVersioned<Schema extends z.ZodType>(
  schemas: Record<number, Schema>,
  text: string,
  file: string,
): z.infer<Schema> {
  const data = readYaml(text, file);
  const { version } = data;
  if (version === undefined) {
    throw new ConfigError(file, [{ path: '', message: 'Missing required key "version"' }]);
  }
  const schema = typeof version === 'number' ? schemas[version] : undefined;
  if (!schema) {
    const supported = Object.keys(schemas).join(', ');
    throw new ConfigError(file, [
      {
        path: 'version',
        message: `Unsupported config version ${JSON.stringify(version)}; this Mishka supports version ${supported}`,
      },
    ]);
  }
  const result = schema.safeParse(data, { reportInput: true });
  if (!result.success) throw new ConfigError(file, toConfigIssues(result.error.issues));
  return result.data;
}

export const parseCentralConfig = (text: string, file = 'mishka.yml') =>
  parseVersioned(central, text, file);

export const parseRepoConfig = (text: string, file = '.mishka.yml') =>
  parseVersioned(perRepo, text, file);
