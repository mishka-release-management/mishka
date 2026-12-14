# Design

## Context

The MVP spec ("GitHub App") lists the permissions (Metadata read; Contents read and write; Pull requests read; Issues read and write; Actions read; Deployments read and write) and the events (`issue_comment`, `issues`, `push`, `workflow_run`, `deployment_protection_rule`). The service needs three secrets: the App ID, its private key and the webhook secret. The repo layout puts `app-manifest.yml` at the root.

GitHub's manifest flow: the browser POSTs a form field `manifest` (JSON) to `https://github.com/settings/apps/new?state=…`, or `https://github.com/organizations/<org>/settings/apps/new?state=…` for an organization. After the person confirms, GitHub redirects to the manifest's `redirect_url` with `?code=…&state=…`. `POST /app-manifests/{code}/conversions` (no auth; the code expires after an hour) returns `id`, `slug`, `pem`, `webhook_secret`, `client_id`, `client_secret` and `html_url`.

## Goals / Non-Goals

**Goals:**

- One definition of the App's permissions, checked against the spec by a test.
- Credentials go only from GitHub to the person's disk.

**Non-Goals:**

- Installation, the server, hosting (see proposal).

## Decisions

### Manifest, in `packages/core/src/app/manifest.ts`

`APP_PERMISSIONS` and `APP_EVENTS` are constants. `appManifest({ name, url, webhookUrl, redirectUrl }): object` returns GitHub's manifest shape: `name`, `url`, `hook_attributes: { url: webhookUrl, active: true }`, `redirect_url`, `public: false`, `default_permissions` (`metadata: read`, `contents: write`, `pull_requests: read`, `issues: write`, `actions: read`, `deployments: write`; GitHub's `write` includes read) and `default_events`.

`app-manifest.yml` at the repo root is generated from `appManifest` with placeholder URLs, by the same `pnpm schemas` script, so documentation readers see it. A test checks the file matches and that it has exactly six permissions and five events, the spec's lists.

### `mishka app create`, in `packages/cli/src/commands/app-create.ts`

Options: `--org <org>` (omit for a personal account), `--webhook-url <url>` (required; prompted for when there's a terminal), `--name <name>` (default `Mishka (<org or login>)`; GitHub lets the person edit it on the form), `--env-file <path>` (default `.env`), `--force`.

1. Check the env file first. If it already sets any of `MISHKA_APP_ID`, `MISHKA_PRIVATE_KEY` or `MISHKA_WEBHOOK_SECRET` and there's no `--force`, exit 1 before anything else happens.
2. Start an HTTP server on `127.0.0.1` with a random free port. Generate a 32-byte random `state`.
3. `GET /` serves a page with a form that POSTs `manifest` to GitHub's URL with `state`, and submits itself. The `redirect_url` is `http://127.0.0.1:<port>/callback`. Open the browser on `http://127.0.0.1:<port>/` with the platform opener (`open`, `xdg-open` or `start`). Also print the URL, for when no browser opens.
4. `GET /callback` checks `state` with a constant-time comparison. A mismatch gets a 400 and is ignored, and the server keeps waiting. On a match, it exchanges `code` through `POST /app-manifests/{code}/conversions` with an unauthenticated client, shows a "you can close this tab" page, and shuts down.
5. Write the env file with mode `0600`: `MISHKA_APP_ID`, `MISHKA_WEBHOOK_SECRET`, and `MISHKA_PRIVATE_KEY` as the PEM with newlines escaped as `\n` in double quotes. Other lines in an existing file are kept. Warn if `.gitignore` in the current directory doesn't ignore the file.
6. Print the App's slug, its settings URL and the install URL (`<html_url>/installations/new`).

The server gives up after 10 minutes, with exit 1. Ctrl-C stops it with exit 130, as in the rest of the CLI. Nothing secret is printed.

If the conversion response fails validation, the App already exists and the code is spent. Nothing is written; the command prints the settings URL (built from `slug`, or from `html_url` when that is a github.com App page, else the list of Apps), the App ID if usable, and how to generate a key and webhook secret and add the three values to the env file by hand. It exits with 2.

### Testing

The browser opener, the HTTP calls and the clock are injected. Tests drive the local server with `fetch`: the start page contains the manifest, a wrong state gets a 400, and a right state with a recorded conversion fixture writes the env file with mode `0600`.

## Risks / Trade-offs

- [GitHub changes the manifest flow] → It has been stable for years, and the fixture-based test pins the shape.
- [The private key lands in a local file] → That's the spec's model: the team holds its own credentials. Mode `0600` and the `.gitignore` warning reduce the risk of committing it.
- [Another process on the same machine could read the state from the start page and call back first] → Outside the threat model: the state is checked and the window is at most 10 minutes.
