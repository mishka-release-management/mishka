export interface ConfigSource {
  text: string;
  /** Names the exact file in errors and warnings. */
  file: string;
}

/** Where config files come from. The merge rules are the same whichever reader is used. */
export interface ConfigReader {
  /** Fails when there is no `mishka.yml`. */
  readCentral(): Promise<ConfigSource>;
  /** A repo's `.mishka.yml` at `ref`, or `null` when it has none. `repo` is `owner/name`. */
  readRepoFile(repo: string, ref: string): Promise<ConfigSource | null>;
}
