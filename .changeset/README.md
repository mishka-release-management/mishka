# Changesets

A pull request that changes a published package needs a changeset. Run `pnpm changeset`, pick the packages and the bump, write one line for the changelog, and commit the new file in this folder.

`develop` is in pre mode (`pre.json`), so the release workflow there opens a "Version Packages (next)" pull request with `-next.N` versions and keeps the used changesets in `pre/`. On `main`, it opens "Version Packages" with normal versions. Merging either one publishes. See [docs/release.md](../docs/release.md).
