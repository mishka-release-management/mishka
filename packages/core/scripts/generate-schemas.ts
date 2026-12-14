// Writes schemas/ and app-manifest.yml from the built package. Run with `pnpm schemas`.
import { writeFileSync } from 'node:fs';
import {
  appManifestYaml,
  auditEventJsonSchemas,
  configJsonSchemas,
  hookJsonSchemas,
  releaseStatusJsonSchemas,
} from '@mishka-release/core';

const schemas = {
  ...configJsonSchemas(),
  ...auditEventJsonSchemas(),
  ...hookJsonSchemas(),
  ...releaseStatusJsonSchemas(),
};

for (const [file, content] of Object.entries(schemas)) {
  writeFileSync(new URL(`../../../schemas/${file}`, import.meta.url), content);
  console.log(`wrote schemas/${file}`);
}

writeFileSync(new URL('../../../app-manifest.yml', import.meta.url), appManifestYaml());
console.log('wrote app-manifest.yml');
