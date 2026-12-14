# Running the Mishka App service

The service receives your GitHub App's webhooks: it refreshes release issues, records passed gates and deploys, and answers deployment protection rules, all as the App's bot. You host it yourself, from the published image or from the `Dockerfile` at the root of this repository.

## Before you start

1. Register the App with `mishka app create`, giving `--webhook-url https://<your host>/webhooks`. It writes the App ID, private key and webhook secret to `.env`, which must never be committed.
2. Install the App on the meta repo and on every service repo in `mishka.yml`.
3. Check the installation from the root of the meta repo:

   ```sh
   mishka doctor --app
   ```

   It reports each repository the App is not installed on, or where the installation is suspended or lacks a permission or an event, and exits 1 if there is any. After the App's permissions change, an owner of the account has to accept them before they apply. `--json` prints the report as JSON.

   It takes `MISHKA_APP_ID` and `MISHKA_PRIVATE_KEY` from the environment. Each one that is unset or empty there is read from `.env` in the current directory. Nothing else in that file is used.

## Running it

```sh
docker run --detach --publish 3000:3000 --restart unless-stopped \
  --env-file .env ghcr.io/mishka-release-management/mishka-app:latest
```

The image has the same channels as the npm packages: `:latest` from `main`, `:next` from `develop`, and a tag for every published version, such as `:0.1.0`. Pin a version in production. To build it yourself instead, run `docker build -t mishka-app .` and use `mishka-app` as the image.

`--env-file` takes the file `mishka app create` writes as it is. The key is there on one line, with its newlines written as `\n` and quotes around it:

```sh
MISHKA_PRIVATE_KEY="-----BEGIN RSA PRIVATE KEY-----\n...\n-----END RSA PRIVATE KEY-----\n"
```

Docker passes those quotes on as part of the value, and the service and `mishka doctor --app` remove one pair from around the private key. No other variable is treated so: if you edit the file by hand, do not quote the other values. `--env-file` reads one variable per line, so a key spread over several lines cannot be passed with it. It also passes on everything else in the file.

The service speaks plain HTTP. Put it behind a proxy or load balancer that serves HTTPS. `POST /webhooks` takes the deliveries, and `GET /healthz` returns 200 while the service is up; the image's `HEALTHCHECK` asks it.

Without Docker, `pnpm install && pnpm build`, then `node packages/app/dist/main.js`. This needs Node 24.

## Environment variables

| Variable | Default | What it does |
|---|---|---|
| `MISHKA_APP_ID` | required | The App's ID. |
| `MISHKA_PRIVATE_KEY` | required | The App's private key, as PEM. Newlines may be written as `\n`, and one pair of quotes may surround it. |
| `MISHKA_WEBHOOK_SECRET` | required | The secret GitHub signs deliveries with. |
| `PORT` | `3000` | The port to listen on. |
| `MISHKA_SHUTDOWN_SECONDS` | `8` | How long accepted work may take to finish when the service is stopped. |
| `MISHKA_MAX_CLIENT_REQUESTS` | `16` | How many requests one address may have in flight; more get 429. |
| `MISHKA_RECONCILE_MINUTES` | `60` | How long after one reconcile of the open releases the next one starts. |
| `MISHKA_RECONCILE_CONCURRENCY` | `4` | How many releases one reconcile works on at once. |
| `MISHKA_APP_HOOKS` | `off` | `on` lets the service run your hooks. See below. |
| `MISHKA_HOOK_ENV_<NAME>` | none | Reaches hooks as `<NAME>`. It may not replace `PATH`, `HOME`, `LANG`, `TZ` or `MISHKA_*`. |

A missing required variable, or a value that cannot be used, stops the service at startup with an error that names the variable.

## Enable the protection rule on each environment

The service can hold a deploy job until the release allows it, but only for environments that ask it to. In **each service repository**, for **each environment** to protect:

1. Open **Settings > Environments** and select the environment.
2. Under **Deployment protection rules**, enable the Mishka App, and save.

An environment without the rule deploys as it did before. Private and internal repositories need GitHub Enterprise for custom deployment protection rules, as [GitHub's documentation](https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/configure-custom-protection-rules) says.

Mishka judges the commit the deployment was made for (`deployment.sha`). A workflow that checks out a different ref deploys something Mishka never saw, so have deploy jobs check out the commit the run was started for.

## Run a single replica

The delivery IDs already seen and the locks that keep one release's work in order are kept in memory. Run exactly one instance, and when you upgrade, stop the old one before the new one takes deliveries (in Kubernetes, the `Recreate` strategy).

## Stopping and missed deliveries

On SIGTERM or SIGINT the service stops the reconcile, answers new deliveries and `/healthz` with 503, and finishes what it had accepted. It exits 0 once that is done. It exits 1, naming what was still running, after `MISHKA_SHUTDOWN_SECONDS` or on a second signal.

Whatever runs the service must wait longer than that before it kills it. The default of 8 seconds fits in the 10 that Docker waits by default. To give work more time, raise both together:

- **Docker:** `--env MISHKA_SHUTDOWN_SECONDS=25` with `docker run --stop-timeout 30` (in Compose, `stop_grace_period: 30s`).
- **Kubernetes:** set `terminationGracePeriodSeconds` in the pod spec above `MISHKA_SHUTDOWN_SECONDS`. It is 30 by default, so a value up to 25 needs no change; for 60, set it to 70.

**GitHub does not send a failed delivery again by itself.** A delivery that arrives while the service is stopping or down stays failed until you redeliver it, in the App's settings under **Advanced > Recent Deliveries**. The scheduled reconcile catches up on missed pushes, deploy runs and ticked boxes, but it does not answer a protection rule request: that deploy job stays waiting until the delivery is redelivered or the job is run again.

## Behind a reverse proxy

The limit of requests in flight is per connection address, and `X-Forwarded-For` is not trusted, as anyone can write it. Behind a proxy every client therefore has the proxy's address and shares one limit. Raise `MISHKA_MAX_CLIENT_REQUESTS` (the service takes 128 connections in all), and limit clients in the proxy if you need to. `/healthz` is not limited.

## Hooks

Hooks are off by default: the service lists a command check as a manual item for someone to run. With `MISHKA_APP_HOOKS=on`, it downloads the meta repo and runs its commands.

**A hook runs as the service's own user, so whoever can change a meta repo's default branch is trusted with the server and the App's secrets.** Turn hooks on only when that is so.

In the image, hooks run with `/bin/sh`, and have `node` and the usual Alpine tools. It has no `bash`, `git`, `curl` or `gh`: to use them, build your own image from this one and install them.
