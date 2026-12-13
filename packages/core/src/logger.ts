/** Where core sends its messages. The CLI and the App supply real implementations. */
export interface Logger {
  debug(message: string): void;
  info(message: string): void;
  warn(message: string): void;
  error(message: string): void;
}

const ignore = (): void => {};

export const noopLogger: Logger = { debug: ignore, info: ignore, warn: ignore, error: ignore };
