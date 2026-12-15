# 01 · Test isolation, fake programs and recorded probes

## Contract unlocked
No test or probe can reach the real profile, and every later slice tests
against recorded behaviour of the real tools, not guesses. Also settles the
risky assumptions before anything is built on them.

## Seam
- `tests/helpers.ts`:
  - `isolatedEnv(home, extraPath?)` sets `HOME` and `USERPROFILE`, and deletes
    `XDG_STATE_HOME`, `XDG_CONFIG_HOME`, `XDG_CACHE_HOME`,
    `CLAUDE_CONFIG_DIR`, `CODEX_HOME` and `CLAUDE_CODE_PLUGIN_CACHE_DIR`.
  - `tempHome(scenario?)` copies `tests/fixtures/stack/homes/<scenario>`.
  - `fakeBin(names)` puts the fake programs first on PATH.
  - Port every `homeEnv()` user in `tests/cli.test.ts` and `tests/ui.test.ts`
    to it.
- `tests/fixtures/bin/npx.mjs` stands in for the skills CLI; `fakeBin()`
  writes the `npx`/`npx.cmd` wrapper beside a copy of Node (see
  [decisions](../decisions.md)). It
  handles `-y skills@<pin> add|remove|ls`, materialises synthetic skills from
  `tests/fixtures/stack/sources/<repo>/`, writes v3 lock entries, sanitises
  `::` names into folders, prints recorded `-l` text, and logs argv to
  `$HASHSTACK_FAKE_LOG`.
- `tests/fixtures/bin/claude.mjs` answers `plugin list --json` from a JSON file in
  HOME. `plugin enable|disable` flip state there.
- `tests/fixtures/stack/` holds recorded data:
  - `lock-v3.json`
  - `installed_plugins.json` and `plugin-list.json`
  - `upstream/<repo>@<sha>.list.txt`: raw `-l` output, ANSI included, for the
    six design sources and dzhng/skills
  - `homes/<scenario>/`: frozen trees
- `tests/stack-network.e2e.ts`, opt-in with `HASHSTACK_E2E_NETWORK=1`. Under a
  temp HOME with the real pinned CLI it runs:
  - install, park recipe, `skills update -g` (the skill must stay parked),
    unpark, delete
  - `add -p` into a temp project, then byte-compares HOME before and after
  - `dzhng/skills`, whose HEAD is ahead of the pin, to answer "does update
    move past the pin?" (no: [probes](../assets/probes.md))

  It runs in the weekly `pins` CI job.
- `specs/stack/assets/probes.md` records each manual probe:
  - **Agents:** for each agent installed here (Claude, Codex, Gemini or
    Antigravity, Cursor if present), list skills with a uniquely named
    fixture skill in place, then parked, then unparked. Use the agent's own
    listing (`/skills`, `gemini skills list`, and so on) in a throwaway
    profile. A model's answer about its skills doesn't count.
  - **ui-ux-pro-max:** which duplicate copy `-s` picks.
  - **The data-loss case for the park recipe.** Put a real, independent
    folder (not a link) with the same name in another agent's root, such as
    `~/.codex/skills/<name>` next to `~/.agents/skills/<name>`. Park the
    `.agents` copy with the move plus `skills remove -g <name> -y` recipe.
    Does `remove` delete or unlink the independent copy?
  - **Claude plugins:** a two-version local marketplace in a temp HOME. Park
    one skill of two, check the sibling still loads, update to v2, and record
    what reappears.

## Human can run
- `node --test "tests/*.test.ts"`, all green.
- `HASHSTACK_E2E_NETWORK=1 node --test tests/stack-network.e2e.ts`.
- Read `assets/probes.md`.

## Verification
- **New test:** with `XDG_STATE_HOME` pointing at a sentinel folder in the
  parent environment, running `status` and a fake install leaves the sentinel
  empty.
- **Network e2e passes:** the parked skill survives `skills update -g`, and
  `add -p` leaves HOME byte-identical.
- **Stop-and-reslice triggers.** If any of these fails, update the README's
  design calls before slice 05 or 06 start:
  - an agent still lists a parked skill in a fresh session;
  - the plugin sibling breaks after parking one skill;
  - `add -p` writes outside the project.
  - `skills remove -g` touches an independent same-name copy. In that case
    park switches to the lock-entry alternative in the README's design call
    1, guarded by a lock-version check.

## Delegated decisions
- Fixture scenario names and layout.
- Which agents can be probed without signing in. Report the rest as
  unconfirmed.

## Must stay green
All existing tests, with unchanged intent. No product code changes.

## Outcome (2026-12-15)
Done. The same-name probe fired its stop trigger, so park takes the lockfile
entry out instead of calling `skills remove` (README design call 1). Plugins
with `readFromFolder` aren't parkable per skill (slice 06). Details in
[probes](../assets/probes.md).

## Feedback that would change this
A probe contradicting research.md: update research.md and the affected slice
first.
