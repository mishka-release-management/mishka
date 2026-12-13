## Deploy

Deploy to each environment in step order. Repositories in a parallel step can deploy together.

<!-- mishka:begin deploy:uat -->
### uat

**Step 1**

- [ ] [api](https://github.com/acme/api/actions/workflows/deploy.yml): run `deploy.yml` with `environment: uat`, `service: api`

**Step 2 (parallel)**

- [ ] [web](https://github.com/acme/web/actions/workflows/deploy.yml): run `deploy.yml`
- worker: No changes, skipped
<!-- mishka:end deploy:uat -->
<!-- mishka:begin deploy:prod -->
### prod

**Step 1**

- [ ] [api](https://github.com/acme/api/actions/workflows/deploy.yml): run `deploy.yml` with `environment: prod`, `service: api`

**Step 2 (parallel)**

- [ ] [web](https://github.com/acme/web/actions/workflows/deploy.yml): run `deploy.yml`
- worker: No changes, skipped
<!-- mishka:end deploy:prod -->