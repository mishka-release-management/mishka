# Changesets

A pull request that changes a published package needs a changeset. Run `pnpm changeset`, pick the packages and the bump, write one line for the changelog, and commit the new file in this folder.

When changesets reach `main`, the release workflow opens a "Version Packages" pull request that bumps the versions and writes the changelogs.
