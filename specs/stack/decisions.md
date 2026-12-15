# Decisions ledger

Calls made during implementation where the spec was silent or the evidence
overruled it. Newest slice last. Verdicts: **sound** (keep), **provisional**
(revisit where noted), **user** (the user may want a say; the provisional call
stands until they answer).

## Slice 01

- **The park recipe changed: lockfile entry out, never `skills remove`.**
  *Sound.* The same-name probe showed `skills remove -g <name>` deletes the
  user's independent folders in `~/.gemini/skills` and `~/.cursor/skills`.
  The README named the lock-entry alternative for exactly this case, guarded
  by a lock-version check; design call 1, data.md and slice 05 now say so.
- **Plugins with `readFromFolder` can't park single skills.** *Provisional,
  revisit in slice 06.* Claude reads them from the marketplace folder, so a
  cache move doesn't hide the skill, and moving files in the marketplace clone
  dirties a checkout Claude updates. The explorer offers "turn the plugin off"
  instead. Only one plugin here is like this; the official ones aren't.
- **Fakes are `.mjs` scripts; `fakeBin()` writes the `npx`/`npx.cmd`
  wrappers beside a copy of Node.** *Sound.* The slice named
  `tests/fixtures/bin/npx` and `npx.cmd`, but `withOwnNodeFirst()` runs the
  npx beside the CLI's own Node, so a fake only wins there (the existing
  `enable` test already worked this way). The Node copy is made once per
  Node version in the temp folder and hard-linked per test. No product code
  changed.
- **`isolatedEnv(home, { only?, prepend? })` also clears `XDG_DATA_HOME`.**
  *Sound.* A desktop session sets it; clearing it costs nothing. `only`
  replaces PATH for the tests that keep real agents out of sight.
- **`run()` in `tests/cli.test.ts` always uses a temp HOME.** *Sound.* One test
  ran `status` against the real HOME.
- **Raw `-l` recordings are committed as fixtures.** *Sound.* They hold skill
  names and one-line descriptions, no `SKILL.md` bodies, and the slice 10
  parser needs the real format (spinner frames, box drawing). Every other
  fixture skill is synthetic.
- **The `add -p` HOME check ignores `~/.npm` and `~/.local/state/gh`.**
  *Sound.* npm's cache and the `gh` CLI's device id change on any run; neither
  is skill state. Everything else in HOME must be byte-identical.
- **"Does update move past the pin?" uses `dzhng/skills`, whose HEAD is ahead
  of the coding pin, instead of a fixture repo.** *Provisional.* A GitHub tree
  URL can't point at a local repo. If upstream HEAD ever equals the pin
  again, that assertion proves nothing until the pin moves.
- **The fake `remove` reproduces the data loss.** *Sound.* The fakes follow
  the recorded behaviour, so a slice that calls `remove` by mistake fails its
  own tests.
- **The fake `add -p` makes `.agents` folders with `.claude` links.**
  *Sound.* That matches `-g` and research.md. The real CLI writes a plain
  `.claude/skills` folder only when `-a claude-code` is the sole target, and
  hashstack never passes `-a`.
- **The network e2e runs only on the weekly schedule.** *Sound.* The `pins`
  job also runs on every push, where a slow network test would only add
  flakiness.

## Slice 02

- **open-design's subset is three skills.** *Sound.* The strict "works
  without the app" rule excludes the two that end in the app's `<artifact>`
  wrapper, even though their HTML works standalone. Easy to add back.
- **Manifest conflicts list only offered skills; upstream collisions are
  caught by folder.** *Sound.* The spec asked for conflict entries for the
  research collisions, but none of them is between offered skills, and the
  validator requires conflict refs to be offered. Show-all picks that collide
  get the resolver's same-name warning instead. The one curated conflict is
  the frontend-design plugin.
- **Hardware has three presets, the third combining kicad-happy, Wokwi and
  the board debugger (manual).** *Sound.* It keeps everything the old bundle
  offered reachable in one choice.
- **`SKILL_NAME` lives in `src/manifest.ts`; `src/skills-cli.ts` enforces it
  and holds `SKILLS_CLI`, `treeUrl` and `parseListing`.** *Sound.* Identity
  rules are data-model rules; the adapter imports them. The pin moved out of
  `cli.ts` so there is one copy.
- **`parseListing` checks the CLI's own "Found N skills" line.** *Sound.* A
  format change fails loudly instead of returning a short list.
- **check-pins licence rule: a licence file at the root or in a skill's
  folder.** *Sound.* anthropics/skills has only per-skill licences.
- **check-pins still reads connectors from `bundles/connectors.json`.**
  *Provisional, removed in slice 08* when connectors move into `stack/`.
- **Unknown keys are refused everywhere in the manifest.** *Sound.* It is how
  "`requires` can't hold a value" is enforced, and it catches typos.
- **`stack/` isn't in package.json `files` yet.** *Provisional, slice 08*:
  nothing in the shipped CLI reads it before then.

## Slice 03

- **Custom may pick any offered skill, not only the category's sources.**
  *Sound.* data.md's own config example puts an open-design skill in Coding;
  the resolver checks that the ref is offered, nothing more.
- **`resolve` also returns `manual` and `ignored`.** *Sound.* Manual sources
  need to show as "selected (manual)", and a stale choice (renamed preset,
  removed offer) has to be visible rather than silently dropped.
- **An empty Custom list displays as Off.** *Sound.* Nothing is selected.
- **The install folder is predicted with the CLI's sanitising rule
  (`folderOf`).** *Sound.* Collisions must be known before installing;
  slice 05 still records the folder that actually appears.
- **A curated conflict suppresses the computed same-name warning for the
  same pair.** *Sound.* One warning, in the curator's words.
