# 11 · Stack profiles and the Minimal example

## Contract unlocked
A profile captures rule files, category picks, extra parks, connectors and
plugin on/off. Switching re-applies all of it. Minimal (core only) ships as
the example.

## Seam
- `src/profiles.ts`: `saveProfile`, `newProfile` and `useProfile` gain the
  stack snapshot (`stack.json`, see data.md). Rule-file handling and
  `BACKED_UP` are unchanged.
- `profile use <name>`:
  1. Take the lock.
  2. Back up, as today.
  3. Save the outgoing profile's snapshot.
  4. Build the plan for the target: rules, unpark, park, install, plugin.
  5. Show the preview.
  6. Apply.

  On failure, config points at the target and the report names what's left;
  rerunning `profile use` converges. Never-installed skills download at their
  recorded pin. A missing source or preset falls back to Custom with a
  warning.
- **Minimal:** `stack/profiles/minimal.json` is created on first use by:
  1. an empty profile
  2. copying the JSON
  3. switching
  4. `wireRules` core-only
  5. saving

  This is the same sequence as `cmdProfileSplit`. It never runs during
  `status`.
- **Panel:** the sidebar profile menu shows a switch preview before applying
  ("parks 4, unparks 2, downloads 1, disables 1 plugin"), the Minimal entry,
  and "not in this profile" for plugins added later.

## Human can run
In a temp HOME:
- save `work` with custom picks, an extra park and a plugin off
- switch to Minimal
- go offline and switch back to `work`: everything returns without the
  network
- switch to a profile that needs a never-installed skill: the preview shows
  the download

## Verification
- **Tests:**
  - save and use round trip, rules and stack together
  - plugin keys respected; plugins installed later left alone
  - unknown preset falls back to Custom
  - offline switch back works through parks only
  - an injected download failure gives the right report and a converging
    rerun
  - Minimal is created only on use
  - `profile split` unchanged
- **Visual:**
  - Brave shots `profile-preview`, `profile-minimal` and `profile-narrow`,
    plus the Tauri shots.
  - `screenshot-critique` as the last check.
  - Non-blocking human review.

## Delegated decisions
Preview wording.

## Must stay green
Backups, `profile split`, rule ownership tests.

## Feedback that would change this
The user wants profiles to skip plugins, or to ship more examples.

## Outcome

Shipped. `profile save|new` store `stack.json` beside the rule files;
`profile use` switches both under the writer lock, with `--dry-run [--json]`
as the preview the panel shows. Minimal ships as `stack/profiles/minimal.json`
and is created on first use. Tests: `tests/profile-cli.test.ts` (round trip,
plugin keys, unknown preset, injected download failure and rerun, rule-only
profiles and `profile split`), a planner test for released parks, and a
panel test for the preview and the example name. Shots:
`assets/before-11/`, `assets/after-11/` (`profile-menu-*`,
`profile-preview-*`, `profile-minimal-*`).

Calls the slice left open:
- **A preset in `stack.json` keeps its resolved picks** (`{preset, picks}`),
  so the Custom fallback has something to fall back to. data.md updated.
- **No `rules` op.** The rule swap happens before the steps, at the same
  point as the config write: if it were a step after the config write, a
  crash between them would make the rerun save the target's choices into
  the profile being left. data.md's Op list no longer names it.
- **Using the active profile again doesn't save its stack first.** It
  re-applies the saved choices, which is how a failed switch converges
  without overwriting either profile. Its rule files are still saved first,
  as before.
- **A switch unparks hand parks the target doesn't list** (`Want.released`),
  unless something else still parks them, so "re-applies all of it" holds
  for extra parks too.
- **"Back up, as today" = the first-write backup** (`ensureBackup()`); a
  switch doesn't make a new backup each time.
- **No confirm on `profile use`,** as before; the panel confirms from the
  preview. The CLI prints the plan before applying.
- **A profile without `stack.json` (`--empty`) switches rules only**, so
  `profile split`'s internal switch leaves the stack alone.
- **Saving records config's plugin switch first, then the live state; unknown
  states are left out.** After a switch the profile's still-installed plugin
  keys become config `plugins`; a plugin no longer installed is skipped
  without a warning.
- **Minimal's rules come from `wireRules(true, true)`**, which includes the
  user's overlay if they have one (rule wiring is a firewall).
- **`status --json` gains `rules.profiles.examples`** (shipped profiles not
  created yet); the panel lists them as "Example". A missing source in a
  Custom pick shows the resolver's existing "not offered" notice.
- **Preview wording:** "Swaps the rule files, then unparks 2, parks 4,
  downloads 1, disables 1 plugin." (the order of the step list), and one
  line for plugins installed later: "not in this profile, so left as they
  are: …". Pre-existing panel issues the critique raised (the narrow tab row
  drops "Deploy targets", the confirm dialog focuses Cancel, the backup time
  is written with dashes, notices share the warning colour) are left alone:
  they're shared components outside this slice.
