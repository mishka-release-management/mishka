import { readFileSync } from 'node:fs';
import { Ajv2020 } from 'ajv/dist/2020.js';
import { parse } from 'yaml';
import { describe, expect, it } from 'vitest';
import {
  auditEventJsonSchemas,
  configJsonSchemas,
  hookJsonSchemas,
  releaseStatusJsonSchemas,
} from '../../src/index.js';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const committed = (file: string) => read(`../../../../schemas/${file}`);

describe('published JSON Schemas', () => {
  it.each([
    ['mishka.schema.json', 'mishka.yml'],
    ['mishka-repo.schema.json', '.mishka.yml'],
  ])('JSON Schema generation: %s validates the spec example %s', (schema, example) => {
    const validate = new Ajv2020().compile(JSON.parse(committed(schema)));
    expect(validate(parse(read(`../fixtures/config/${example}`)))).toBe(true);
    expect(validate({ version: 1, unexpected: true })).toBe(false);
  });

  it.each(
    Object.entries({
      ...configJsonSchemas(),
      ...auditEventJsonSchemas(),
      ...hookJsonSchemas(),
      ...releaseStatusJsonSchemas(),
    }),
  )('JSON Schemas are up to date: %s (run "pnpm schemas")', (file, generated) => {
    expect(committed(file)).toBe(generated);
  });
});
