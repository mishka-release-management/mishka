import {
  appInstallationAuth,
  createGitHubClient,
  type AppClientOptions,
  type AppCredentials,
  type GitHubClient,
} from '@mishka-release/core';

/** A verified webhook body. Each handler checks the fields it reads. */
export type WebhookPayload = Record<string, unknown>;

/** The App installation an event came from. The server drops an event that names none. */
export function installationOf(payload: WebhookPayload): number | undefined {
  const id = (payload['installation'] as { id?: unknown } | null | undefined)?.id;
  return typeof id === 'number' && Number.isSafeInteger(id) ? id : undefined;
}

export interface HandlerContext {
  eventName: string;
  payload: WebhookPayload;
  deliveryId: string;
  /** The release this run is for: one of the keys `keyOf` returned. */
  key: string;
  /** Acts as the App's bot in the installation the event came from. */
  client: GitHubClient;
  /**
   * Aborted when the run takes too long. The queue then moves on, so a handler must stop, and
   * above all must write nothing more: pass this to whatever it awaits and check it.
   */
  signal: AbortSignal;
}

export interface Handler {
  /**
   * The releases the event concerns, as `releaseKey` writes them. It may read from GitHub but
   * must not write, as it does not wait for the queue. `[]` drops the event; a repeated key
   * counts once. It has a deadline, and `signal` is aborted when that passes.
   */
  keyOf(
    eventName: string,
    payload: WebhookPayload,
    client: GitHubClient,
    signal: AbortSignal,
  ): Promise<readonly string[]>;
  /** Runs once per key. It must be idempotent. */
  handle(context: HandlerContext): Promise<void>;
}

/** Which handlers run for which event. */
export class HandlerRegistry {
  readonly #handlers: { eventName: string; action: string; handler: Handler }[] = [];

  /** `action` `'*'` matches every action, and events that have none, such as `push`. */
  on(eventName: string, action: string, handler: Handler): this {
    this.#handlers.push({ eventName, action, handler });
    return this;
  }

  /** The handlers for an event, in the order they were registered. */
  match(eventName: string, action: unknown): Handler[] {
    return this.#handlers
      .filter((h) => h.eventName === eventName && (h.action === '*' || h.action === action))
      .map((h) => h.handler);
  }
}

export type ClientFor = (installationId: number) => Promise<GitHubClient>;

/** One client per installation, kept so that its installation token is reused. */
export function installationClients(
  credentials: AppCredentials,
  options: AppClientOptions = {},
): ClientFor {
  const clients = new Map<number, Promise<GitHubClient>>();
  return (installationId) => {
    let client = clients.get(installationId);
    if (!client) {
      const auth = appInstallationAuth({ ...credentials, ...options, installationId });
      client = createGitHubClient({ ...options, auth });
      clients.set(installationId, client);
      // A failure is not kept: the next event tries again.
      client.catch(() => clients.delete(installationId));
    }
    return client;
  };
}
