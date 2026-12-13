import { z } from 'zod';
import { CentralConfigV1, RepoConfigV1 } from './schema/v1.js';

export const SCHEMA_BASE_URL =
  'https://raw.githubusercontent.com/mishka-release-management/mishka/main/schemas/';

/** The published JSON Schemas, keyed by file name under `schemas/`. */
export function configJsonSchemas(): Record<string, string> {
  const files = {
    'mishka.schema.json': CentralConfigV1,
    'mishka-repo.schema.json': RepoConfigV1,
  };
  return Object.fromEntries(
    Object.entries(files).map(([file, schema]) => {
      // "input" describes what a person writes, so keys with defaults stay optional.
      const { $schema, ...rest } = z.toJSONSchema(schema, {
        target: 'draft-2020-12',
        io: 'input',
      });
      return [
        file,
        `${JSON.stringify({ $schema, $id: SCHEMA_BASE_URL + file, ...rest }, null, 2)}\n`,
      ];
    }),
  );
}
