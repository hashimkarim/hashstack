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
