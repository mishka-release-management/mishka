import {
  appInstallationAuth,
  createGitHubClient,
  type AppClientOptions,
  type AppCredentials,
  type GitHubClient,
} from '@mishka/core';

/** A verified webhook body. Each handler checks the fields it reads. */
export type WebhookPayload = Record<string, unknown>;

export interface HandlerContext {
  eventName: string;
  payload: WebhookPayload;
  deliveryId: string;
  /** The release this run is for: one of the keys `keyOf` returned. */
  key: string;
  /** Acts as the App's bot in the installation the event came from. */
  client: GitHubClient;
}

export interface Handler {
  /**
   * The release or releases the event concerns, as `releaseKey` writes them, read from the
   * payload alone. None means the handler does not run.
   */
  keyOf(payload: WebhookPayload, eventName: string): string | readonly string[] | undefined;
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
