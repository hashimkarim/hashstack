# 06 · Plugin adapter, plugin-skill parking and drift

## Contract unlocked
- Claude plugins are listed and switched through Claude's own CLI.
- Single skills inside a plugin can be parked.
- When a plugin update brings a parked skill back, it is shown as drifted and
  re-parked on apply.

## Seam
- `src/plugins.ts`:
  - `installed(home)`: reads `claude plugin list --json` when `claude` is on
    PATH. Otherwise it falls back to reading `installed_plugins.json`, with
    `enabled: unknown`.
  - `setEnabled(id, on, run)`: runs `claude plugin enable|disable <id>`, then
    checks the state before and after.
  - `skillDirs(record)`: finds `skills/*`, manifest-declared paths and a root
    `SKILL.md`, bounded to the plugin's install path.
- `src/park.ts` gains the `{plugin, skill}` key. The move unit is that skill's
  folder only. For a manifest-declared or root skill, the unit is its
  activation file, per slice 01's probe. The rest of the plugin is never
  touched.
- **A plugin whose `plugin list --json` record has `readFromFolder` is not
  parkable per skill.** Slice 01's probe: for a plugin sourced inside its
  marketplace folder, Claude reads the plugin from `readFromFolder` (inside
  `~/.claude/plugins/marketplaces/…`), so moving a skill out of the cache
  doesn't hide it, and moving it out of the marketplace clone dirties a git
  checkout that Claude updates. Those rows show "park not supported for this
  plugin; turn the plugin off instead", and park refuses with that message.
- `src/inventory.ts` marks a parked plugin skill `drifted` when the plugin's
  version differs from `meta.plugin.version` and the skill exists again.
  Re-parking replaces the stored copy with the new version's.
- Unparking when the old version folder is gone restores into the current
  version only if the skill's path still exists there. Otherwise it reports
  "moved or removed upstream" and keeps the backup.
- `hashstack plugin on|off <id>` is added.
- The README states plainly:
  - Claude Code owns plugin folders;
  - official plugins auto-update;
  - a parked plugin skill comes back until hashstack next runs `apply`;
  - `plugin off` is the switch Claude supports.

## Human can run
In a temp HOME with the fixture marketplace:
- list the plugin's two skills
- park one; the sibling is still listed by the fake `claude`
- bump the fixture to v2: `hashstack skills` shows drift
- apply re-parks it

## Verification
- `tests/plugins.test.ts` covers:
  - list parsing
  - malformed JSON
  - `claude` missing
  - enable/disable idempotent
  - the hooks, commands and manifest of the parked plugin are untouched
  - a shared cache across scopes is listed once
  - drift detection
  - re-park replaces the stored copy
  - unpark after the version folder is swept
- Slice 01's real-Claude probe result is cited in the test file header.

## Delegated decisions
The minimum Claude Code version supported, measured from the probe.

## Must stay green
No writes to `~/.claude/settings.json` or `installed_plugins.json` (asserted by
hashing them before and after).

## Feedback that would change this
The user prefers whole-plugin on/off only after seeing drift in practice.

## Outcome

Built as specified, with these calls where the slice was silent:

- **`skillDirs(record)` lives in `src/inventory.ts`, not `plugins.ts`.**
  Inventory lists plugin skills and must not import an adapter, and park must
  move exactly what inventory lists, so the one implementation sits at the
  lower layer. `plugins.ts` owns listing and on/off only.
- **Manifest-declared paths:** an entry that holds a `SKILL.md` is one skill
  (its unit is the `SKILL.md`); otherwise each subfolder with a `SKILL.md` is
  a skill (its unit is the folder). A root skill is named by its frontmatter
  `name`, else by the plugin, so its key holds across versions. Claude's docs
  describe these layouts; slice 01 probed only `skills/<name>/`, so the
  root and declared-path cases are **unprobed against real Claude**.
- **No `installed_plugins.json`, no plugins:** `installed()` then returns
  nothing without starting `claude`. It keeps every test that doesn't set up
  plugins away from a real `claude` on the PATH, and `status` stays fast.
- **`claude` missing, failing, or printing something other than a list** all
  fall back to `installed_plugins.json` with `enabled: "unknown"`. Unknown
  plugins are listed (they may be loaded) but their skills can't be parked:
  the file doesn't say whether Claude reads the plugin from `readFromFolder`.
- **One record per plugin id**; an enabled record wins over a disabled one.
- **Re-park is `park()`**: parking a key whose skill is back on disk writes
  the new `meta.plugin` first, then replaces the stored copy. Apply (slice 07)
  calls `park()` for each drifted key.
- **Unpark uses the current version only, never the parked-from folder**
  (Claude ignores an orphaned folder). Into the current version when it is
  the parked version and the skill's parent folder exists there; "moved or
  removed upstream" when the version differs and lacks the skill (an update
  writes every skill upstream still has, per the probe); and when the current
  version already has the skill again, the older parked copy is dropped and
  unpark reports it.
- **Delete of a parked plugin skill re-parks it first**, so a copy an update
  brought back is deleted too; restore goes through unpark and reports the
  same three outcomes.
- **`ParkMeta.entry` gains `"file"`** for a `SKILL.md`-only unit (data.md).
- **`hashstack skills` and the park commands use the real plugin port;
  `status`, `doctor` and the panel's token count still don't count plugin
  skills,** as the README said before this slice. Plugin records are read
  once per run.
- **`plugin on|off` asks first and holds the writer lock**, like park.
  Recording toggles in config `plugins` waits for config v2 (slice 07).

**Minimum Claude Code version:** 2.1.346, the version slice 01 probed. Nothing
older is verified.
