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

### R9. PATH from a desktop launch (re-run 2026-12-17, slice 05a3)
- **Measured:** a debug build of the Tauri app with `HASHSTACK_CLI`
  pointing at a throwaway probe (not committed) that stood in for
  the CLI child. It recorded the app's PATH, the child's PATH, which Node
  ran, and what `src/cli.ts`'s `locate()` (`which <bin>`) finds for
  python3, node, npx, git, gh, uv, uvx, claude, pio, cargo, bun, brew and
  wokwi-cli. Each launch went through a temporary `.desktop` file under
  `systemd-run --user` (the user manager's environment), with XDG
  dirs redirected to scratch; the files and units were removed after.
  PATHs below are summarised with `~`, not quoted.
- **Linux, GNOME 50 on Wayland, Fedora 44: measured.** GDM starts the
  session through a login shell, so gnome-shell's PATH already holds the
  shell profile's additions (`~/.local/bin`, `~/.cargo/bin`, `~/.bun/bin`,
  nvm, Homebrew, conda, then `/usr/local/bin`, `/usr/bin`). The user
  manager's PATH is byte-identical to gnome-shell's and to three apps
  already running from the menu (`app-gnome-*.scope`), so the
  `systemd-run` launch stands in for a menu click; it was not a literal
  click. The app found a new-enough Node on that PATH and passed it to the
  child unchanged. **Found:** every probed tool the terminal finds.
  **Missed:** none (wokwi-cli isn't installed anywhere).
- **Order differs:** from the desktop session `node` resolved to nvm's
  24.14, from the agent's terminal to Homebrew's 26.13. A need with
  `version.min` can read differently between a terminal and a desktop
  launch even when the tool is found.
- **Simulated, PATH forced to systemd's default**
  (`/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin`, a session that
  never sourced the profile). Not evidence of any real launcher. The
  distro's `/usr/bin/node` (22.23) was new enough, so the app passed that
  bare PATH to the child. **Found:** python3, node, npx, git, gh, cargo
  (distro packages). **Missed:** uv, uvx, claude, pio, bun, brew, all
  installed under the home folder or Homebrew.
- **Simulated, no Node on the app's PATH** (PATH forced to a scratch dir
  holding only `which`). `desktop/common/node.rs` asked `$SHELL -ilc` for
  its PATH, found Node there and gave the child the login shell's PATH;
  the child found uv, uvx, claude, pio, bun and brew. Its missing git and
  gh and a GTK crash (no `bwrap`) are artifacts of a PATH without
  `/usr/bin`, not desktop findings. That login shell took 35 s cold and
  4.1 s warm against `node.rs`'s 5 s cap. The first try exited 1 after
  8 s without a report; the cause was not determined.
- **macOS: not available, unmeasured.** (Reported, not measured: a
  launchd app gets `/usr/bin:/bin:/usr/sbin:/sbin`, without Homebrew.)
- **Windows: not available, unmeasured.**
- **Finding from the code:** the desktop apps already do a login-shell
  lookup, for Node only, and hand its PATH to the CLI when the app's own
  PATH has no Node 22.20+. So the CLI sees a bare desktop PATH only when
  a new-enough Node is already on it.
- **Feeds:** B05a3-1, B05a3-2, the `cantCheck` row in words.md, 07b.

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
| Dialogs and palette under CSP | 05a2 | Do shadcn Dialog, Sheet and a command palette render and focus-trap with `style-src 'self'` and no inline styles? | no CSP violation in the console; keyboard works | fall back to shadcn Dialog plus a plain listbox |
| PATH from a desktop launch (run 2026-12-17, see R9) | 05a3 | What PATH does the Tauri window's CLI child see when launched from the desktop menu, and can `locate()` find a user-installed tool? | the observed PATH recorded per OS available | word `cantCheck` for a desktop PATH; no login-shell lookup |
| gpui budget | G0 | What does one category page end to end cost in gpui against W2? | ≤ 2.5× | H2: the human may move gpui to a second wave |
