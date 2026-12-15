# Probes (slice 01, run 2026-12-15)

Every probe ran under a throwaway HOME with a minimal environment
(`env -i HOME=<tmp> USERPROFILE=<tmp> PATH=<node>:/usr/bin:/bin`), never the
real profile. Versions: `skills@1.11.0`, Claude Code 2.1.346, Gemini CLI
0.71.1, Codex CLI 0.177.4. The repeatable parts live in
`tests/stack-network.e2e.ts` (weekly CI) and the fakes in
`tests/fixtures/bin/`.

## skills CLI

| Probe | Result |
|---|---|
| `add -g <tree URL> -s a -s b -y` with `~/.claude` present | Folders in `~/.agents/skills/<dir>`, relative links in `~/.claude/skills/`, lock `~/.agents/.skill-lock.json` `version: 3` with `{commit, installedAt, ref, skillFolderHash, skillPath, source, sourceType, sourceUrl, updatedAt}` per skill. Recorded as `tests/fixtures/stack/lock-v3.json` (synthetic values). |
| **Same-name data-loss case.** Independent real folders at `~/.codex/skills/write-docs`, `~/.gemini/skills/write-docs`, `~/.cursor/skills/write-docs`; park `~/.agents/skills/write-docs` by moving it, then `remove -g write-docs -y` | **`remove` deleted the `.gemini` and `.cursor` folders** (not links, the user's own). `.codex` survived. Lock entry and the `.claude` link removed. **Stop trigger fired**: park switched to the lock-entry alternative (README design call 1). |
| Move a folder away, then `update -g -y` | Reinstalled at the locked ref. `dzhng/skills` HEAD (`e8208f78`) is ahead of the pin (`c363ed38`); every lock entry stayed at the pin. **`update` does not move past the pin.** |
| Move the folder **and** delete its lock entry, then `update -g -y` | Stays parked; same-name folders in other roots untouched. Moving it back and restoring the entry verbatim: `ls -g` lists it again with its source. |
| `add <tree URL> -s write-tests -a claude-code --no-gitignore -y` with cwd = a project | Real folder at `./.claude/skills/write-tests` (no `.agents` copy when only Claude is targeted), `./skills-lock.json` `version: 2` with `{commit, computedHash, ref, skillPath, source, sourceType}`. In HOME, only npm's cache and `~/.local/state/gh/device-id` (written by the `gh` CLI, which the skills CLI consults) changed. Not a skill write; the e2e ignores those two paths. |
| `add <tree URL> -l` for the six design sources and `dzhng/skills` | Recorded raw, ANSI included, as `tests/fixtures/stack/upstream/<owner>_<repo>@<sha>.list.txt`. Installable skills: anthropics/skills 20, heydamir/unslop 1, nexu-io/open-design **170**, meta/astryx 1, ui-ux-pro-max-skill 7, stitch-skills 16, dzhng/skills 38. |
| `add … -l --json` | Refused: "The --json flag cannot be combined with --list." |
| ui-ux-pro-max: `-s ui-ux-pro-max` | Installs the `.claude/skills/ui-ux-pro-max/SKILL.md` copy (lock `skillPath`), not `cli/assets/skills/`. |
| Slice 12 (2026-12-15): `add -g <tree URL at c363ed38> -s write-spec -y`, then the same at `e8208f78` (`dzhng/skills` HEAD) | One folder, `~/.agents/skills/write-spec`; the lock entry's `ref` and `commit` both move to the second commit, `installedAt` kept. A re-add at a new commit is how a managed skill updates to a moved pin. |
| Slice 12: `add -s review` at the pin, move `review` aside, then `update -g write-spec -y` | Only `write-spec` is checked: `review` stays missing (a bare `update -g -y` would reinstall it), and `write-spec` stays at its locked commit. The named form touches one skill. |

## Agents: does a parked skill disappear?

A fixture skill `hs-probe-zq7` in `~/.agents/skills`, listed by the agent's
own command, then parked (moved out), then unparked.

| Agent | Result |
|---|---|
| Gemini CLI | **Confirmed.** `gemini skills list` lists it in place, prints "No skills discovered." when parked, lists it again after unpark. It also reads `~/.gemini/skills`. |
| Claude Code | **Unconfirmed.** No signed-out command lists skills; `claude plugin details` covers plugin skills only. Sign-in files are never copied into a throwaway profile. |
| Codex | **Unconfirmed.** No skills listing command. |
| Antigravity (`agy`) | **Unconfirmed.** No skills listing command. |
| Cursor (`cursor-agent`) | **Unconfirmed.** No skills listing command. |

## Claude plugins

A local marketplace in a temp HOME, plugin with skills `alpha` and `beta`.

| Probe | Result |
|---|---|
| Plugin with its own source (`{"source": "url", "url": "file://…"}`) | `plugin list --json` has `installPath` in `~/.claude/plugins/cache/<mkt>/<plugin>/<version>`, no `readFromFolder`. Moving `skills/alpha` out of the cache: `plugin details` shows `Skills (1) beta`, so the sibling is intact. `plugin update` to 2.0.0 writes a new `2.0.0/` folder with **`alpha` back**; `1.0.0/` gets `.orphaned_at`. Drift-and-re-park (slice 06) holds. |
| Plugin sourced inside its marketplace (`"source": "./plugins/…"`, a local marketplace) | `plugin list --json` adds `readFromFolder` (the marketplace's own folder). After moving `alpha` out of the cache, `plugin details` still lists `alpha, beta`: Claude reads this plugin from `readFromFolder`. On this machine one installed plugin has `readFromFolder` (inside `~/.claude/plugins/marketplaces/`); the official ones don't. **Slice 06: such plugins are not parkable per skill.** |
| `installed_plugins.json` | `version: 2`, `plugins.<id>[] = {scope, installPath, version, installedAt, lastUpdated, gitCommitSha, entryDeclarations?}`. Recorded as `tests/fixtures/stack/installed_plugins.json` and `plugin-list.json` (synthetic ids, `$HOME` placeholder). |

## Not probed

- Windows parking (junctions, copies): no Windows runner.
- Whether a running agent session drops a parked skill: parking applies to new
  sessions, as research.md says.
