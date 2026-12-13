## Deploy

Deploy to each environment in step order. Repositories in a parallel step can deploy together.

<!-- mishka:begin deploy:uat -->
### uat

**Step 1**

- [ ] [api](https:&#x2F;&#x2F;github.com&#x2F;acme&#x2F;api&#x2F;actions&#x2F;workflows&#x2F;deploy.yml)

**Step 2 (parallel)**

- [ ] [web](https:&#x2F;&#x2F;github.com&#x2F;acme&#x2F;web&#x2F;actions&#x2F;workflows&#x2F;deploy.yml)
- worker: No changes, skipped
<!-- mishka:end deploy:uat -->
<!-- mishka:begin deploy:prod -->
### prod

**Step 1**

- [ ] [api](https:&#x2F;&#x2F;github.com&#x2F;acme&#x2F;api&#x2F;actions&#x2F;workflows&#x2F;deploy.yml)

**Step 2 (parallel)**

- [ ] [web](https:&#x2F;&#x2F;github.com&#x2F;acme&#x2F;web&#x2F;actions&#x2F;workflows&#x2F;deploy.yml)
- worker: No changes, skipped
<!-- mishka:end deploy:prod -->