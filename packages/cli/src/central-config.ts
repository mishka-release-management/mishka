import {
  createLocalConfigReader,
  parseCentralConfig,
  type CentralConfig,
} from '@mishka-release/core';

/** The `mishka.yml` in `directory`. Read it before connecting: a bad file needs no token. */
export async function readCentralConfig(directory: string): Promise<CentralConfig> {
  const { text, file } = await createLocalConfigReader({ dir: directory }).readCentral();
  return parseCentralConfig(text, file);
}
