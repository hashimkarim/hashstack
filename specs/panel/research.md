# Research

Probe facts, findings from the code, and spikes still to run. Each probe is
labelled **re-run 2026-12-15** (executed again while writing this spec) or
**reported** (measured by a planning draft and not executed again). No
probe touched the real HOME's hashstack state; network probes were plain
unauthenticated GETs.

## Probe facts

### R1. A SKILL.md at a pinned commit, from raw.githubusercontent.com (re-run 2026-12-15)
- **Measured:** Node `fetch` of
  `https://raw.githubusercontent.com/anthropics/skills/c82f95bc9d46711013adb11f692bcd915f559ce0/skills/frontend-design/SKILL.md`
  with a generic User-Agent.
- **Result:** 200, `text/plain; charset=utf-8`, 9,363 bytes, 302 ms (the
  draft reported ~220 ms). No API quota is used: raw content is not counted
  against the REST limit.
- **Feeds:** D2, slices 05a1 and 06.

### R2. GitHub tree API per repo@commit (re-run 2026-12-15)
- **Measured:** `GET https://api.github.com/repos/<repo>/git/trees/<sha>?recursive=1`
  for `anthropics/skills@c82f95b…` and `nexu-io/open-design@b7b1fc1…`.
- **Result:** both 200 and `truncated: false`. anthropics/skills: 20
  SKILL.md files, 311 ms. open-design: 16,822 entries, 565 SKILL.md files,
  2.6 s (the draft reported ~1 s). `x-ratelimit-remaining` dropped by one
  per call from an unauthenticated limit of 60 per hour.
- **Feeds:** D2 (tree only for non-curated entries, one cached call per
  repo@commit), slice 05a1.

### R3. `claude plugin list --json` cost (reported)
- **Measured:** wall time on an empty profile, against `status --json`.
- **Result (not re-run; timings on another day will differ, as R1 and R2
  did):** ~0.2–0.3 s floor for `claude plugin list --json`;
  `status --json` ~0.19 s. Asking Claude would more than double status.
- **Feeds:** the split into `health --json` (slice 07a), D5.

### R4. Listing descriptions are full sentences (reported)
- **Measured:** recorded listings in `tests/fixtures/stack/upstream/` and
  fresh `skills add <url> -l` listings for the curated sources.
- **Result:** descriptions are whole sentences, long enough to estimate
  tokens ("about N") and to feed the existing near-duplicate check before
  install.
- **Feeds:** D4, slice 09 ("Similar to X" before install).

### R5. gpui-component 0.10 widgets (reported)
- **Measured:** the crate's component list.
- **Result:** dialog, sheet, switch, radio, command, table, collapsible,
  input and virtual_list exist; every mockup C2 build note has a native
  counterpart.
- **Feeds:** slice G0's budget spike; G5 (the command widget for the
  palette).

### R6. The maintainer's machine strands nothing (re-run 2026-12-15)
- **Measured:** `ls ~/.config/hashstack`.
- **Result:** only `config.json` (pre-v2 keys `enabled`, `connected`,
  `setupDone`, per the draft) and `overlay/`; no park store. Renaming the
  store and bumping the config version loses nothing here.
- **Feeds:** D15.

### R8. Components under the CSP (spike 05a2, run 2026-12-17)
- **Measured:** a throwaway fixture page (not merged) mounting shadcn
  Dialog, Sheet, RadioGroup and Switch as they are in `web/` today, plus
  shadcn Command (cmdk 1.1.1) inside its `CommandDialog`, opened by
  Ctrl K. Built with the real `web/vite.config.ts` into `src/ui/` and
  served by `startUi()` from `src/ui.ts`; the run asserted the real
  `style-src 'self'` header on the `/` response. Two engines:
  - Chromium (a headless Chromium-family browser), with console capture
    and a `securitypolicyviolation` listener.
  - WebKitGTK 2.54.3 (`webkit2gtk-4.1`, the library Tauri uses on Linux)
    in MiniBrowser driven by `WebKitWebDriver` under GTK's headless
    broadway backend. Broadway reports `devicePixelRatio` -1/96, so layout
    and screenshots there are garbage: clicks went through `el.click()`,
    keys through WebDriver key actions, violations through the same
    listener. So WebKitGTK gives CSP and keyboard evidence only: no
    console capture, synthetic clicks, no rendering. The Tauri shell itself was not run (no Xvfb); it adds no CSP
    of its own (none in `tauri.conf.json`) and loads the server's URL, so
    the header under test is the one it gets.
- **Controls (the check is not deaf):** an injected `<style>` element is
  reported in both engines (`style-src-elem`, plus Chromium's "Applying
  inline style violates…" console error). A build without the
  `react-remove-scroll` alias logs one violation per open of Dialog,
  Sheet and the palette in both engines, so that alias
  (`web/src/lib/remove-scroll.tsx`) is what makes Radix overlays pass,
  and it covers the palette too. The only `createElement("style")` left
  in `app.js` is React DOM's `<style precedence>` path, which nothing
  uses.
- **Result (both engines, with the alias):** zero violations across
  open, use and close of every component.
  - Dialog and Sheet: open; Tab and Shift+Tab (12 each) stay inside;
    Escape closes; focus returns to the trigger.
  - RadioGroup and Switch: on the page, clicks change state in both
    engines; inside both overlays they take focus in the Tab cycle. Arrow
    keys inside the radio group were not checked (not in the slice's
    list).
  - Palette: Ctrl K opens it with focus in the input; Down, Down, Up move
    the selection (Home, Writing, Coding); typing filters ("upd" leaves
    Updates); Enter picks it and closes; Tab stays inside; Escape closes.
  - Shots of each open state (Chromium):
    [assets/spike-05a2/](assets/spike-05a2/). An unprimed critique found
    every component rendered fully.
- **For W1a and W5:**
  - `npx shadcn add command` adds `cmdk`, `command.tsx`,
    `input-group.tsx` and `textarea.tsx`, and offers to overwrite
    `dialog.tsx`, `button.tsx` and `input.tsx`: answer no. `--yes` does
    not answer that prompt; it waits for input.
  - Today's shadcn `CommandDialog` needs its children wrapped in
    `<Command>`; without it cmdk throws "Cannot read properties of
    undefined (reading 'subscribe')" on open.
  - `CommandDialog` puts its sr-only title outside `DialogContent`, so the
    title text stays in the page while the palette is closed.
- **Feeds:** W1a (Dialog and Sheet route stands), W3, W5 (cmdk route, no
  fallback).

## Findings from the code

### F1. Rule-backup restore writes `~/.claude/settings.json`
`BACKED_UP` in `src/profiles.ts` includes `.claude/settings.json`;
`restore()` copies it back in the present branch and deletes it in the
absent branch. That breaks the firewall "never write
`~/.claude/settings.json`". Fix in slice 03b (D10).

### F2. Labels disagree across surfaces
Web `AGENT_NAMES` says "Gemini / Antigravity", gpui `agent_label` says
"Gemini CLI"; gpui `confirm_text` says "parked"; `RULES_TEXT` (web) and
`rules_label` (gpui) are two hand-kept copies. One owner: `src/words.ts`,
generated `desktop/gpui/src/words.rs` (slice 02).

### F3. Clients hand-copy CLI types
`web/src/lib/hashstack.ts` re-declares `State`, `SkillRow`, `Preview` and
more, and has dropped the conflict `kind` and `plugin` fields.
`desktop/gpui/tests/fixtures/state.json` is hand-kept. Slice 01 replaces
both with `src/contract.ts` and generated goldens.

### F4. The web build has no Node types
`web/tsconfig.app.json` has `types: ["vite/client"]` (the `@types/node`
in `web/package.json` serves the Vite config's program, not the app).
`src/inventory.ts` imports `node:crypto`, `node:fs` and `node:path`, and
`src/stack-state.ts` takes a `Place` with `NodeJS.ProcessEnv`, so the
app can't import types from them without dragging Node in.
`src/contract.ts` must own the wire types itself and import nothing from
Node (slice 01).

### F5. The Tauri e2e drives the old shell
`desktop/tauri/test/e2e.ts` waits on `#stack article` and clicks
`#tab-stack`, `#tab-skills`, `#tab-deploy`, `#skill-park`, `#skill-unpark`,
`#preset-academic`, `#apply-academic` and the setup ids. All of them go
away with the new shell; slice W1a owns rewriting it.

### F6. Things the mockup shows with no source
"You've edited it" (no modified state), plugin "Update available"
(Claude reports no latest version), "hashstack: newer version" (only after
an explicit check), "2 of 5 steps left" (no journal). See D20 to D23.
These are permitted differences in every compare against mockup C2.

### F7. `requires` is free text
`Requirement = { label, docs? }`. Nothing machine-checkable exists. Slice
05b1 adds `check`; slice 07b runs it (D24).

### F8. Tested version vs pin is a curator fault
A preset's `check.commits[repo]` can differ from the source's `ref`. CI
should fail it (D23); Home shows it as info only.

### F9. `status --json` spawns `which`, not `claude`
`detectAgents()` in `src/cli.ts` calls `locate()`, which spawns
`which`/`where`. `status` never starts `claude` (`state()` reads the stack
with no plugin port). So status is not spawn-free, only Claude-free; D25
keeps one PATH owner.

### F10. Preset rows need a sentence the manifest lacks
Mockup C2 shows a plain sentence per choice; `Preset` has only `title`
(D26, slice 05b1).

### F11. The panel server caps ref lists at 64
`refList()` in `src/ui.ts`. Enable all for a large source can't be a ref
list; it is a source intent (slice 04).

### F12. Try with single refs is already in the CLI
`hashstack try <c> <ref…> --project <dir>` exists and the server accepts
`picks`; only the panel control is missing. That gap belongs to slice W6b,
not to the CLI gap slice 08.

## Spikes still to run

| Spike | Slice | Question | Pass | If it fails |
|---|---|---|---|---|
| SKILL.md route | 05a1 | Does tree plus frontmatter-name match find the same folder as a real install's `skillPath`, for every curated offer? | 100% match on the curated sources; a raw fetch of each path returns 200 | use the `skills add -p` fallback (D2), record it, H2 |
| Dialogs and palette under CSP | 05a2 | Do shadcn Dialog, Sheet and a command palette render and focus-trap with `style-src 'self'` and no inline styles? | no CSP violation in the console; keyboard works (ran 2026-12-17: passed in Chromium; CSP and keyboard passed in WebKitGTK, R8) | fall back to shadcn Dialog plus a plain listbox |
| PATH from a desktop launch | 05a3 | What PATH does the Tauri window's CLI child see when launched from the desktop menu, and can `locate()` find a user-installed tool? | the observed PATH recorded per OS available | word `cantCheck` for a desktop PATH; no login-shell lookup |
| gpui budget | G0 | What does one category page end to end cost in gpui against W2? | ≤ 2.5× | H2: the human may move gpui to a second wave |
