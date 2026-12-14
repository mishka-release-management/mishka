// Writes schemas/ from the built package. Run with `pnpm schemas`.
import { writeFileSync } from 'node:fs';
import { auditEventJsonSchemas, configJsonSchemas, hookJsonSchemas } from '@mishka/core';

const schemas = { ...configJsonSchemas(), ...auditEventJsonSchemas(), ...hookJsonSchemas() };

for (const [file, content] of Object.entries(schemas)) {
  writeFileSync(new URL(`../../../schemas/${file}`, import.meta.url), content);
  console.log(`wrote schemas/${file}`);
}
