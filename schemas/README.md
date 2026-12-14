# JSON Schemas

Generated from the zod schemas in `packages/core/src` by `pnpm schemas`. Do not edit by hand.

`audit-event.schema.json` describes the JSON in the `<!-- mishka:event {...} -->` header of each audit comment.

`hook-input.schema.json` and `hook-result.schema.json` are version 1 of the command hook contract: the JSON a hook reads on stdin (and from the file named in `MISHKA_HOOK_INPUT`), and the one JSON value it must print on stdout.

`status.schema.json` is version 1 of the document `mishka status --json` prints.

For completion and validation in your editor, add one of these as the first line of a config file:

```yaml
# yaml-language-server: $schema=https://raw.githubusercontent.com/mishka-release-management/mishka/main/schemas/mishka.schema.json
```

```yaml
# yaml-language-server: $schema=https://raw.githubusercontent.com/mishka-release-management/mishka/main/schemas/mishka-repo.schema.json
```

The URLs resolve once the schemas reach `main`. Editors do not check cross-references, such as a `deploy_order` entry naming an unknown repo; Mishka does.
