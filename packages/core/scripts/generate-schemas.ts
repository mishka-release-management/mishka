// Writes schemas/ from the built package. Run with `pnpm schemas`.
import { writeFileSync } from 'node:fs';
import { configJsonSchemas } from '@mishka/core';

for (const [file, content] of Object.entries(configJsonSchemas())) {
  writeFileSync(new URL(`../../../schemas/${file}`, import.meta.url), content);
  console.log(`wrote schemas/${file}`);
}
