# Design

## Context

Three places run git with `cwd` set to a directory the user may not control: `runGit` in core, `git()` in `compare-checkout.ts`, and `check-ignore` in `env-file.ts`. Windows' CreateProcess searches the current directory before PATH unless `NoDefaultCurrentDirectoryInExePath` is set.

## Goals / Non-Goals

**Goals:**

- No git call can pick an executable from the checkout on any OS.

**Non-Goals:**

- See proposal.

## Decisions

1. Add one helper in core, `gitExec(dir, args, options)`, that runs `execFile(git, ['-C', dir, ...args], { cwd: os.tmpdir() })`. It also sets `NoDefaultCurrentDirectoryInExePath=1` in the child env on Windows as defense in depth.
2. Resolve `git` to an absolute path from `PATH` once per process (skip any `PATH` entry that is relative or equals the checkout), and fail with a clear error when it isn't found.
3. Route `runGit`, `compare-checkout`'s `git` (keeping its `SAFE` flags) and `env-file`'s `check-ignore` through the helper. Add an ESLint `no-restricted-imports` rule (or a test) that flags any new `execFile('git'` outside the helper.
4. The scenario test runs on every OS by injecting the platform and PATH: it plants `git.exe` (and `git`) in a temp checkout and asserts the resolved path is the PATH one and the child `cwd` is not the checkout.

## Risks / Trade-offs

- [`git -C` behaves differently from `cwd` for relative paths in args] → The callers pass paths relative to the checkout, and `-C` makes git resolve them the same way. Tests cover `hash-object --path` and `check-ignore`.
