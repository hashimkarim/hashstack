# Requirement installs: hashstack installs the tools a skill needs

When you choose a preset whose skills need a command-line tool you don't
have, hashstack installs that tool too, as one more previewed step. Picking
Astryx installs the Astryx CLI; picking Scrapling installs the `scrapling`
command. A tool that needs admin rights, a system package manager, a secret
or an account stays a "set this up yourself" item with a docs link, as
today.

## Scope: what hashstack will and won't install

- **Will:** a program from a public package registry, installed as you,
  into your own user folders, by a package manager already on your PATH:
  - `npm`: `npm install -g <package>@<version>`, into npm's global prefix;
  - `uv`: `uv tool install <package>==<version>`, into uv's tool folder.

  These are the only two kinds, because they are the only two a shipped
  requirement uses (Astryx: npm; Scrapling: uv). A new kind is added only
  with a requirement that uses it.
- **Won't:** sudo or any elevation, apt/dnf/brew/winget/choco, curl-pipe-sh
  installers, language runtimes (Python, Node), anything that reads or
  stores a secret (API keys, tokens), MCP servers or agent settings. Those
  requirements keep `docs` only. Today that is: Python itself, uv itself
  (its official installer is a script), wokwi-cli (not on any registry),
  `WOKWI_CLI_TOKEN`, and the Stitch MCP server and key.

## The recipe: `Requirement.install`

```ts
type Install =
  | { npm: string; version: string }              // a package name: [@scope/]name
  | { uv: string; version: string; then?: string[][] };   // a PyPI name, optionally with [extras]
type Requirement = { label: string; docs?: string; check?: Check | "by-hand"; install?: Install };
```

- **Data, never a command string.** The package, the exact version and any
  follow-up arguments are separate fields, each checked by a strict regex
  in `src/manifest.ts` (package names, `x.y.z` versions, plain-word args;
  no spaces, quotes or shell metacharacters), because on Windows the
  package manager starts through a shell (`src/run.ts`). A recipe without
  an exact version is refused when the manifest loads.
- **Only with a checkable program.** `install` needs `check: { bin }`, so
  the result can be verified the same way the need is. A `"by-hand"`
  requirement with `install` is refused.
- **`then`:** argument lists run, in order, with the requirement's first
  `bin` after the install (Scrapling's `scrapling install`, which downloads
  its browsers). Each is started directly, never through a shell, except as
  `src/run.ts` already does for Windows shims.
- Owner: `src/manifest.ts` validates and types it; `stack/connectors.json`
  shares the same `requires` checker (it ships in the repo, so it is as
  trusted as the manifest).

This reverses two written rules, as a recorded exception like LS-1:
`specs/panel/data.md` "Needs" says nothing but a found program's version
probe is ever started (B07b-2), and the manifest's requirement checker
refuses every key but `label`, `docs` and `check`. Both still hold for
everything except an `install` the user confirmed in a preview.

## When a step is planned

- An **install step** (`Op { op: "tool" }`) is planned for every requirement
  of a source **in use** (the same rule health uses: a pick, a preset's
  manual source, a connected app) whose need reads **`notFound`** and that
  has a recipe whose package manager (`npm`, or `uv`) is on PATH.
- Never on `cantCheck`: a desktop PATH that can't see your tools must not
  reinstall them on every apply.
- A too-old program (`notFound` with a version below `min`) gets the step
  too: the recipe's pinned version is the one hashstack vouches for.
- When the package manager is missing, no step is planned; health's item
  keeps its docs link, and its detail says which manager the install needs.
- The needs check runs where the plan is built (`src/stack-state.ts`), not
  in `plan()`, which stays pure: its caller passes the tool ops in.
- **Order:** tool steps run after every skill, plugin and enable/disable step
  and before manual steps (`ORDER` in `src/plan.ts`). A failed tool install
  stops the run there, as any failed step does, but every skill has
  already landed; applying again retries only what is left.
- A repeated `stack apply` plans the step again only while the need still
  reads `notFound`, so a successful install is never repeated.

## What you see

- Step text (`src/steps.ts`): `Install <label> with npm (<package>@<version>)`
  / `... with uv (<package>==<version>)`, a label's leading "The" read as
  "the" ("Install the Astryx CLI with npm (@astryxdesign/cli@0.7.29)"); a
  `then` adds `, then run <bin> <args>`.
- Health (`src/health.ts`): a `needMissing` item whose requirement has a
  usable recipe gets the fix `stack-apply` ("Install it") instead of the docs
  link; without one, the docs link as today.
- A choice's needs line on the panel's category page reads "Needs the Astryx
  CLI, which hashstack installs when you apply" when apply can install it, with
  no docs link; `health --json` carries the sentence (`NeedResult.line`) and
  `installs`, so a choice you haven't made says it too. `hashstack compare`
  lists labels only.

## Running it

- The adapter (`src/apply.ts`) runs the package manager found on PATH with
  structured arguments through the existing `Runner`, then each `then`, then
  re-checks the need. A need still not `met` after a zero exit is a failed
  step ("installed, but <bin> isn't on your PATH": npm's global bin or
  uv's tool folder may be missing from PATH), with the docs link.
- A non-zero exit fails the step with the manager's last stderr lines. A
  permission error (npm's `EACCES` on a root-owned prefix) says to fix the
  npm prefix and links npm's docs; hashstack never retries with sudo.
- Nothing is recorded: hashstack doesn't uninstall tools when you leave a
  choice (other things may use them), and removal is never a step.

## Pins

- Every recipe pins an exact version. `scripts/check-pins.ts` (live mode,
  run in CI's pins job) checks each one exists on its registry (`npm view
  <pkg>@<version> version`; PyPI's JSON for `<name>/<version>`). The
  recorded mode skips recipes and says so. This is a script, not the CLI:
  `src/fetch.ts`'s allowlist is unchanged.

## Shipped recipes

| Requirement | Recipe |
| --- | --- |
| The Astryx CLI (`astryx`) | `npm` `@astryxdesign/cli` `0.7.29` |
| The Scrapling CLI (`scrapling`) | `uv` `scrapling[all]` `0.5.4`, then `scrapling install` |

Scrapling's requirement is split in two: "Python 3.10 or newer" (no recipe)
and "The Scrapling CLI" (the recipe), because a version probe reads only
the first program and a recipe must have one program to verify.

## Firewalls

- No `install` runs without a successful `--dry-run --json` preview that
  listed it (the server's 409 rule covers it like any step).
- No sudo, no system package manager, no shell strings, no secrets.
- Tests use `fakeBin()` package managers; manual probes set
  `npm_config_prefix=<tmp>` and `UV_TOOL_DIR`/`UV_TOOL_BIN_DIR=<tmp>` so
  nothing lands in the real prefix.

## Decisions

- **RI-1.** Only `npm` and `uv`, each with a real consumer. Alternative:
  pipx and cargo too (no consumer yet).
- **RI-2.** Install steps come from a need's state at plan time, not from the
  plan's install ops, so applying again retries a failed tool install.
- **RI-3.** Tools are never uninstalled. Alternative: record and remove
  them with the choice (risks removing something the user relies on).
- **RI-4.** This is the one exception to "a need starts nothing but its
  version probe" (B07b-2), for a step the user confirmed.
- **RI-5.** An install step shows as a `Step` of kind `install`, like a
  skill's, so `StepKind` and the clients' step labels are unchanged.
  Alternative: a new `tool` kind (one more label in every client for the
  same verb).
- **RI-6.** A planned install step alone is not an unfinished apply in
  health: its `needMissing` item, with the `stack-apply` fix, says it.
  Alternative: both items (one finding shown twice).
