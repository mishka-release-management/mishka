# End-to-end tests

The `e2e/` package runs the 72 cases of the MVP test plan against the `mishka-demo` sandbox org, with the real CLI, the real App and real GitHub. It is private and never published. `pnpm test` does not run it; it needs secrets and the network.

Each case is a Gherkin scenario in `e2e/features/`, one feature file per suite (A to F), run by Vitest with QuickPickle. Test names start with the case ID, so `-t "B7"` picks one case.

## What a run does

1. Checks this machine first: the settings, the CLI and App builds, the sandbox tool and `cloudflared` (or Docker and the image in container mode). Every problem is listed at once and nothing runs.
1. Checks that `<E2E_ORG>/demo-meta` carries the `mishka-sandbox` topic, and stops before any write if not.
2. Starts the App once for the whole run: the workspace build with Node (default), the Docker image (`E2E_APP=container`, as CI does), or none, using the one `up` started (`E2E_APP=attach`).
3. Starts one Cloudflare tunnel to it, waits until the tunnel is connected, and points the App's webhook at `<tunnel>/webhooks`. See [Tunnels](#tunnels).
4. Before each suite, resets the sandbox with `mishka-demo/sandbox-setup`, sets `release.bot` and `release.owners` in `demo-meta`'s `mishka.yml`, and adds the App as a deployment protection rule on `uat` and `prod`.
5. Runs the scenarios in order, checking what landed on GitHub: comments, audit events, issue bodies, approvals.
6. At the end, stops the tunnel and the App, and writes the App's log to `e2e/reports/app.log`.

## Running it on your machine

You need Node 24, pnpm, [`cloudflared`](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/) (`brew install cloudflared` on a Mac), and Docker only for `E2E_APP=container` and case F7.

```bash
pnpm install
pnpm build
# any folder works; this puts it at <repos>/mishka-demo/sandbox-setup
git clone https://github.com/mishka-demo/sandbox-setup ../mishka-demo/sandbox-setup
(cd ../mishka-demo/sandbox-setup && npm ci && npm run build)
cp e2e/.env.example e2e/.env   # then fill it in
```

`e2e/.env` is ignored by git. Never commit it.

| Command | What it does |
|---|---|
| `pnpm --filter @mishka-release/e2e up` | Starts the App and a tunnel, points the webhook at it, applies the sandbox preconditions, prints the URL and streams the App's log. Stays up until Ctrl-C, for playing around in `mishka-demo` with the CLI in another terminal. Does not reset. |
| `pnpm --filter @mishka-release/e2e up --watch` | The same, and rebuilds and restarts the App when `packages/app/src` or `packages/core/src` changes. The tunnel and webhook stay the same. |
| `pnpm --filter @mishka-release/e2e test` | Runs all six suites. Add a path to run one suite, for example `test features/c-`, or `-t "C3"` for one case. |
| `E2E_APP=attach pnpm --filter @mishka-release/e2e test -t "B7"` | Runs one case against the App `up` already started, without restarting anything. Cases that restart the App are skipped. |
| `pnpm --filter @mishka-release/e2e reset` | Resets the sandbox and reapplies the preconditions. |
| `pnpm --filter @mishka-release/e2e report` | Opens the HTML report of the last run in your browser. Use this rather than the `npx vite preview` hint Vitest prints, whose path only works from `e2e/`. |

Remember to run `pnpm build` after changing the CLI or the App, unless `up --watch` is doing it for you.

## Tunnels

GitHub has to reach the App on your machine, so every run opens a Cloudflare tunnel. There are two kinds:

- **Quick tunnel (default).** Needs nothing but `cloudflared`: no Cloudflare account, no settings. Each run gets a new random `trycloudflare.com` address. This is what contributors use. It takes a few seconds longer to start, and Cloudflare gives it no uptime guarantee.
- **Named tunnel (optional).** A tunnel in your own Cloudflare account, with a fixed hostname. It starts faster and is steadier, so it suits the maintainer and CI. Set both `E2E_TUNNEL_TOKEN` and `E2E_WEBHOOK_URL`, and the run uses it; leave both unset for a quick tunnel.

To set up a named tunnel, with a domain on Cloudflare:

1. In the Cloudflare dashboard, go to **Networking > Tunnels**, click **Create Tunnel**, and name it, for example `mishka-e2e`.
2. Pick **Docker** as the environment and copy the token after `--token` in the command shown. Don't run the command.
3. Open the tunnel, click **Add route**, pick **Published application**, and route a hostname such as `e2e-webhooks.<your-domain>` to `http://localhost:3000`.
4. Set `E2E_TUNNEL_TOKEN` to the token and `E2E_WEBHOOK_URL` to `https://e2e-webhooks.<your-domain>/webhooks`, in `e2e/.env` or, for CI, as the `E2E_TUNNEL_TOKEN` secret and `E2E_WEBHOOK_URL` variable of the `e2e` environment.

Only one machine can use a named tunnel at a time, the same as the App's webhook.

## Where the time goes

The run prints how long the App and tunnel took to start, each suite prints its setup time by phase (reset, preconditions, clone), and every step slower than `E2E_SLOW_STEP_SECONDS` is printed with its time as it finishes. The reset and `mishka open` are usually the slowest parts. For a quick rerun of one case:

```bash
# once, in another terminal
pnpm --filter @mishka-release/e2e up
# then, as often as you like
E2E_APP=attach E2E_RESET=false pnpm --filter @mishka-release/e2e test features/a- -t "A2"
```

This skips the App and tunnel start and the reset. Cases that build on earlier ones may need those earlier cases, or a `reset`, first.

## Sharing mishka-demo

The suites and manual testing use the same org and the same App, so:

- A suite resets the org, which wipes a release you were trying by hand.
- Only one App receives webhooks at a time. Starting `up` or a run moves the webhook to your tunnel, so a run on someone else's machine, or in CI, stops getting events.
- Between runs nothing answers the App's webhooks. A deploy started then waits on its protection rule until an App comes back.

The CI workflow runs one e2e run at a time, but it cannot see local runs. Say in the team chat before you start one.

## Settings

| Name | Required | What it is |
|---|---|---|
| `E2E_ORG` | yes | The sandbox org, `mishka-demo` |
| `E2E_GH_TOKEN` | yes | Classic token of an org owner with `repo`, `workflow`, `admin:org` and `project` |
| `E2E_SECOND_GH_TOKEN` | no | Token of a second org member with the Write role on `demo-meta`: a fine-grained token owned by the org, for `demo-meta` only, with Issues read and write (Metadata read comes with it). It ticks sign-off boxes and posts a comment. Without it, B4, B5, B11 and E3 are skipped |
| `E2E_APP_ID` | yes | The mishka-demo App's ID |
| `E2E_APP_SLUG` | yes | The App's slug, `mishka-mishka-demo`. The bot login is `<slug>[bot]` |
| `E2E_APP_PRIVATE_KEY` | yes | The App's private key, newlines written as `\n` |
| `E2E_WEBHOOK_SECRET` | yes | The App's webhook secret |
| `E2E_SANDBOX_SETUP_DIR` | yes | A built checkout of `mishka-demo/sandbox-setup`: relative to the `e2e/` folder (so `../../mishka-demo/sandbox-setup` when it sits beside `mishka/` in one repos folder), absolute, or `~/...` |
| `E2E_APP` | no | `process` (default), `container` or `attach` |
| `E2E_IMAGE` | no | Image for `container` mode, default `mishka-app:e2e` |
| `E2E_WAIT_SECONDS` | no | How long to wait for an effect, default 60 |
| `E2E_QUIET_SECONDS` | no | How long "nothing is posted" watches, default 20 |
| `E2E_DEPLOY_WAIT_SECONDS` | no | How long to wait for a deploy run, default 300 |
| `E2E_RESET` | no | `false` skips the sandbox reset before each suite, to rerun a case quickly |
| `E2E_SLOW_STEP_SECONDS` | no | Steps at least this slow are printed with their time, default 5 |
| `E2E_TUNNEL_TOKEN` | no | A named tunnel's token; with `E2E_WEBHOOK_URL`, used instead of a quick tunnel |
| `E2E_WEBHOOK_URL` | no | The named tunnel's webhook URL, `https://<hostname>/webhooks` |
| `E2E_CLOUDFLARED` | no | Path to `cloudflared`, when it is not on `PATH` |

## CI

`.github/workflows/e2e.yml` runs on every push to `develop`, nightly at 07:00 UTC, and by hand from the Actions tab with an optional suite letter. It never runs on pull requests, so forks never see its secrets.

It uses the `e2e` environment. Set it up once under **Settings > Environments**:

- Required reviewers: the maintainer. Deployment branches: `develop`, plus a `feature/*` branch while it is being worked on.
- Variables: `E2E_ORG`, `E2E_APP_SLUG`, and `SANDBOX_SETUP_REF` (the `sandbox-setup` commit to use).
- Secrets: `E2E_GH_TOKEN`, `E2E_APP_ID`, `E2E_APP_PRIVATE_KEY`, `E2E_WEBHOOK_SECRET`, and optionally `E2E_SECOND_GH_TOKEN`.
- Optionally, for a named tunnel: the `E2E_TUNNEL_TOKEN` secret and the `E2E_WEBHOOK_URL` variable.

Each run uploads `e2e-reports`, holding the HTML report, the JUnit report and the App's log. To view the HTML report from CI, unzip it and run `npx vite preview --outDir html --open` in the unzipped folder; the report loads its data over HTTP, so opening `index.html` straight from disk shows nothing.

## Reports

Every run, local or CI, writes `e2e/reports/`:

- `html/`: Vitest's HTML report, with each case, its steps, its error and its timing. `pnpm --filter @mishka-release/e2e report` serves and opens it.
- `junit.xml`: in CI only, one entry per case.
- `app.log`: the App's log for the whole run.

## Tags

| Tag | Meaning |
|---|---|
| `@suite-a` to `@suite-f` | The suite a feature belongs to |
| `@second-account` | Needs `E2E_SECOND_GH_TOKEN`; skipped without it |
| `@owns-app` | Stops or restarts the App; skipped in `attach` mode |
| `@known` | A known issue: the case is expected to fail, and the run fails if it starts passing. A second tag names the issue |
