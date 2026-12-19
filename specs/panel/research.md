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

### R7. SKILL.md route (run 2026-12-17, spike 05a1)
- **Measured:** for each of the 11 skills-cli sources in `stack/manifest.json`,
  one `GET api.github.com/repos/<repo>/git/trees/<ref>?recursive=1`, then a
  raw GET at the pin for every `skill.md` blob, every symlink and the
  discovery config files (`.claude-plugin/marketplace.json`,
  `.claude-plugin/plugin.json`, `skills.sh.json`, `skills-lock.json`). Tree
  route: the offer's folder is the `skill.md` blob whose frontmatter name
  (hashstack's `frontmatter()`) equals the offer. The connector source
  (`hashimkarim/android-agent-lab`) was read from a local clone at the pin,
  not over the network.
- **The lockfile side, and where each value comes from:** the spike made
  no network `skills add`. A pinned add always runs `git clone` from
  github.com, and its telemetry, audit and `gh` fallbacks reach other
  hosts, all outside this spike's network allowance (B05a1-2). Each row's
  `skillPath` is labelled:
  **L** = a real install's lockfile at the pin (the maintainer's global
  lock, `dzhng/skills@c363ed3…`, 11 rows); **P** = the recorded real-install
  probe (`specs/done/stack/assets/probes.md`, 1 row); **C** = the pinned
  skills CLI 1.11.0's own `discoverSkills` + `filterSkillsForAdd`, run
  offline over a checkout rebuilt from the tree (directories, `skill.md` and
  config bodies, symlinks; other files empty), path derived as its
  `getSkillRepoPaths` does (38 rows); **A** = the same code over a
  `git archive` of the local clone (2 rows).
- **Calibration of C:** it reproduced all 12 L and P rows. Run unfiltered,
  it lists exactly the skill counts of the recorded `add -l` fixtures in
  `tests/fixtures/stack/upstream/` (anthropics/skills 20, open-design 170,
  ui-ux-pro-max-skill 7, stitch-skills 16, dzhng/skills 38, kicad-happy 11,
  thesis-skills 7, wokwi 4). Not calibrated: tie-breaking. All 12 real rows
  had a single candidate, so no real install has yet confirmed which copy
  wins where a name has two.
- **Result:**
  - Raw fetch: all 716 raw GETs returned 200 (45 offer SKILL.md files:
    144 ms min, 200 ms median, 370 ms max, six at a time). Every network
    offer's raw body (50 of 52; the 2 connector offers were read from the
    local clone, not fetched) hashes to its tree entry's git blob sha, so
    what is fetched is byte for byte the file at the pin.
  - Tree plus frontmatter name: **47 of 52 offers unique and equal to the
    lockfile `skillPath`; 5 ambiguous** (two folders carry the name). None
    resolved to a wrong folder. In all 5, both SKILL.md copies are
    byte-identical (same blob sha), so either serves the same text; in 4
    of them the folders differ (other files).
  - The CLI's priority: the CLI took the copy under its own priority
    containers (`skills/` over `plugins/_official/examples/`,
    `.claude/skills/` over `cli/assets/skills/`). Its tree-only discovery,
    `findSkillMdPaths`, which runs only on unpinned blob installs, narrows
    all 50 network offers to that one candidate. This is a candidate
    tie-break, checked against C, not against a real install.
  - Beyond the offers (input for slice 06): in open-design, 29 of the 170
    listed names have more than one tree candidate, and for 7 of them the
    copies differ (deck-guizang-editorial, deck-open-slide-canvas,
    deck-swiss-international, frontend-slides, hatch-pet, ppt-keynote,
    high-end-visual-design). ui-ux-pro-max-skill has 6 duplicated names,
    all identical. Every other source has none. On 2 open-design files
    (neither offered) hashstack's parser reads a name where the CLI's YAML
    parser reads none.
  - Quota: 11 tree calls took `x-ratelimit-remaining` from 60 to 49
    (221–570 ms each, none `truncated`). The cached rerun made 0 calls.
    Raw GETs use no quota.
- **Reconciles with R1 and R2:**
  - R1's "9,363 bytes" for frontend-design is the JavaScript string length.
    The file is 9,390 bytes (9,363 UTF-16 units).
  - R2's "565 SKILL.md files" in open-design counts paths ending in
    `SKILL.md`; 3 of them are `references/source-*-SKILL.md`. There are 562
    `skill.md` blobs.
  - The probe (same pin, `8b1c526…`) names a `cli/assets/skills/` copy.
    That copy exists for 6 sibling skills, not for ui-ux-pro-max itself, so
    that offer has one candidate.
- **Feeds:** D2 as amended by B05a1-1, slices 05b1 and 06.

| Source | Offer | Tree path (frontmatter name) | Lockfile `skillPath` | Match | Raw | Bytes |
|---|---|---|---|---|---|---|
| anthropics/skills | frontend-design | `skills/frontend-design/SKILL.md` | `skills/frontend-design/SKILL.md` (C) | yes | 200 | 9,390 |
| heydamir/unslop | unslop | `skills/unslop/SKILL.md` | `skills/unslop/SKILL.md` (C) | yes | 200 | 32,353 |
| nexu-io/open-design | design-brief | 2 candidates: `plugins/_official/examples/design-brief/SKILL.md`, `skills/design-brief/SKILL.md` | `skills/design-brief/SKILL.md` (C) | ambiguous | 200 / 200 | 13,805 / 13,805 |
| nexu-io/open-design | reference-design-contract | `skills/reference-design-contract/SKILL.md` | `skills/reference-design-contract/SKILL.md` (C) | yes | 200 | 5,366 |
| nexu-io/open-design | pptx-html-fidelity-audit | 2 candidates: `plugins/_official/examples/pptx-html-fidelity-audit/SKILL.md`, `skills/pptx-html-fidelity-audit/SKILL.md` | `skills/pptx-html-fidelity-audit/SKILL.md` (C) | ambiguous | 200 / 200 | 14,169 / 14,169 |
| meta/astryx | astryx | `plugins/astryx/skills/astryx/SKILL.md` | `plugins/astryx/skills/astryx/SKILL.md` (C) | yes | 200 | 2,673 |
| nextlevelbuilder/ui-ux-pro-max-skill | ui-ux-pro-max | `.claude/skills/ui-ux-pro-max/SKILL.md` | `.claude/skills/ui-ux-pro-max/SKILL.md` (P) | yes | 200 | 18,653 |
| nextlevelbuilder/ui-ux-pro-max-skill | design-system | 2 candidates: `.claude/skills/design-system/SKILL.md`, `cli/assets/skills/design-system/SKILL.md` | `.claude/skills/design-system/SKILL.md` (C) | ambiguous | 200 / 200 | 7,458 / 7,458 |
| nextlevelbuilder/ui-ux-pro-max-skill | ui-styling | 2 candidates: `.claude/skills/ui-styling/SKILL.md`, `cli/assets/skills/ui-styling/SKILL.md` | `.claude/skills/ui-styling/SKILL.md` (C) | ambiguous | 200 / 200 | 10,945 / 10,945 |
| nextlevelbuilder/ui-ux-pro-max-skill | banner-design | 2 candidates: `.claude/skills/banner-design/SKILL.md`, `cli/assets/skills/banner-design/SKILL.md` | `.claude/skills/banner-design/SKILL.md` (C) | ambiguous | 200 / 200 | 7,071 / 7,071 |
| google-labs-code/stitch-skills | stitch::generate-design | `plugins/stitch-design/skills/generate-design/SKILL.md` | `plugins/stitch-design/skills/generate-design/SKILL.md` (C) | yes | 200 | 13,672 |
| google-labs-code/stitch-skills | stitch::manage-design-system | `plugins/stitch-design/skills/manage-design-system/SKILL.md` | `plugins/stitch-design/skills/manage-design-system/SKILL.md` (C) | yes | 200 | 8,103 |
| google-labs-code/stitch-skills | design-md | `plugins/stitch-utilities/skills/design-md/SKILL.md` | `plugins/stitch-utilities/skills/design-md/SKILL.md` (C) | yes | 200 | 8,081 |
| google-labs-code/stitch-skills | enhance-prompt | `plugins/stitch-utilities/skills/enhance-prompt/SKILL.md` | `plugins/stitch-utilities/skills/enhance-prompt/SKILL.md` (C) | yes | 200 | 6,640 |
| google-labs-code/stitch-skills | stitch-loop | `plugins/stitch-utilities/skills/stitch-loop/SKILL.md` | `plugins/stitch-utilities/skills/stitch-loop/SKILL.md` (C) | yes | 200 | 12,121 |
| google-labs-code/stitch-skills | stitch::react-components | `plugins/stitch-build/skills/react-components/SKILL.md` | `plugins/stitch-build/skills/react-components/SKILL.md` (C) | yes | 200 | 10,350 |
| dzhng/skills | write-spec | `skills/plan/write-spec/SKILL.md` | `skills/plan/write-spec/SKILL.md` (L) | yes | 200 | 18,713 |
| dzhng/skills | implement-spec | `skills/implement/implement-spec/SKILL.md` | `skills/implement/implement-spec/SKILL.md` (L) | yes | 200 | 15,943 |
| dzhng/skills | close-spec | `skills/implement/close-spec/SKILL.md` | `skills/implement/close-spec/SKILL.md` (L) | yes | 200 | 6,540 |
| dzhng/skills | review | `skills/review/review/SKILL.md` | `skills/review/review/SKILL.md` (L) | yes | 200 | 1,908 |
| dzhng/skills | code-review | `skills/review/code-review/SKILL.md` | `skills/review/code-review/SKILL.md` (L) | yes | 200 | 22,284 |
| dzhng/skills | refactor-change | `skills/review/refactor-change/SKILL.md` | `skills/review/refactor-change/SKILL.md` (L) | yes | 200 | 12,778 |
| dzhng/skills | write-docs | `skills/implement/write-docs/SKILL.md` | `skills/implement/write-docs/SKILL.md` (L) | yes | 200 | 3,739 |
| dzhng/skills | write-tests | `skills/implement/write-tests/SKILL.md` | `skills/implement/write-tests/SKILL.md` (L) | yes | 200 | 10,896 |
| dzhng/skills | explore-unknowns | `skills/plan/explore-unknowns/SKILL.md` | `skills/plan/explore-unknowns/SKILL.md` (L) | yes | 200 | 6,845 |
| dzhng/skills | screenshot-critique | `skills/visual/screenshot-critique/SKILL.md` | `skills/visual/screenshot-critique/SKILL.md` (L) | yes | 200 | 10,096 |
| dzhng/skills | compare-screenshots | `skills/visual/compare-screenshots/SKILL.md` | `skills/visual/compare-screenshots/SKILL.md` (L) | yes | 200 | 10,672 |
| aklofas/kicad-happy | kicad | `skills/kicad/SKILL.md` | `skills/kicad/SKILL.md` (C) | yes | 200 | 81,037 |
| aklofas/kicad-happy | datasheets | `skills/datasheets/SKILL.md` | `skills/datasheets/SKILL.md` (C) | yes | 200 | 11,429 |
| aklofas/kicad-happy | bom | `skills/bom/SKILL.md` | `skills/bom/SKILL.md` (C) | yes | 200 | 22,871 |
| aklofas/kicad-happy | emc | `skills/emc/SKILL.md` | `skills/emc/SKILL.md` (C) | yes | 200 | 13,175 |
| aklofas/kicad-happy | spice | `skills/spice/SKILL.md` | `skills/spice/SKILL.md` (C) | yes | 200 | 25,390 |
| aklofas/kicad-happy | jlcpcb | `skills/jlcpcb/SKILL.md` | `skills/jlcpcb/SKILL.md` (C) | yes | 200 | 11,399 |
| aklofas/kicad-happy | lcsc | `skills/lcsc/SKILL.md` | `skills/lcsc/SKILL.md` (C) | yes | 200 | 12,226 |
| aklofas/kicad-happy | pcbway | `skills/pcbway/SKILL.md` | `skills/pcbway/SKILL.md` (C) | yes | 200 | 8,859 |
| aklofas/kicad-happy | digikey | `skills/digikey/SKILL.md` | `skills/digikey/SKILL.md` (C) | yes | 200 | 18,893 |
| aklofas/kicad-happy | mouser | `skills/mouser/SKILL.md` | `skills/mouser/SKILL.md` (C) | yes | 200 | 11,688 |
| aklofas/kicad-happy | element14 | `skills/element14/SKILL.md` | `skills/element14/SKILL.md` (C) | yes | 200 | 11,340 |
| wokwi/skills | debug-esp32-firmware | `skills/debug-esp32-firmware/SKILL.md` | `skills/debug-esp32-firmware/SKILL.md` (C) | yes | 200 | 4,080 |
| wokwi/skills | find-memory-leaks | `skills/find-memory-leaks/SKILL.md` | `skills/find-memory-leaks/SKILL.md` (C) | yes | 200 | 3,791 |
| wokwi/skills | test-lvgl-ui | `skills/test-lvgl-ui/SKILL.md` | `skills/test-lvgl-ui/SKILL.md` (C) | yes | 200 | 3,770 |
| wokwi/skills | verify-esp-idf-build | `skills/verify-esp-idf-build/SKILL.md` | `skills/verify-esp-idf-build/SKILL.md` (C) | yes | 200 | 3,097 |
| hashimkarim/thesis-skills | thesis-writing | `skills/thesis-writing/SKILL.md` | `skills/thesis-writing/SKILL.md` (C) | yes | 200 | 4,271 |
| hashimkarim/thesis-skills | thesis-research | `skills/thesis-research/SKILL.md` | `skills/thesis-research/SKILL.md` (C) | yes | 200 | 3,045 |
| hashimkarim/thesis-skills | thesis-literature-review | `skills/thesis-literature-review/SKILL.md` | `skills/thesis-literature-review/SKILL.md` (C) | yes | 200 | 2,711 |
| hashimkarim/thesis-skills | thesis-citations | `skills/thesis-citations/SKILL.md` | `skills/thesis-citations/SKILL.md` (C) | yes | 200 | 2,953 |
| hashimkarim/thesis-skills | thesis-latex | `skills/thesis-latex/SKILL.md` | `skills/thesis-latex/SKILL.md` (C) | yes | 200 | 2,775 |
| hashimkarim/thesis-skills | thesis-presentation | `skills/thesis-presentation/SKILL.md` | `skills/thesis-presentation/SKILL.md` (C) | yes | 200 | 2,268 |
| hashimkarim/thesis-skills | convert-pdfs-to-markdown | `skills/convert-pdfs-to-markdown/SKILL.md` | `skills/convert-pdfs-to-markdown/SKILL.md` (C) | yes | 200 | 4,220 |
| D4Vinci/Scrapling | scrapling-official | `agent-skill/Scrapling-Skill/SKILL.md` | `agent-skill/Scrapling-Skill/SKILL.md` (C) | yes | 200 | 27,750 |
| hashimkarim/android-agent-lab | adb-coordination | `skills/adb-coordination/SKILL.md` | `skills/adb-coordination/SKILL.md` (A) | yes | not fetched (local clone) | 6,255 |
| hashimkarim/android-agent-lab | android-agent-lab-projects | `skills/android-agent-lab-projects/SKILL.md` | `skills/android-agent-lab-projects/SKILL.md` (A) | yes | not fetched (local clone) | 2,774 |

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

### R10. gpui budget (G0, measured 2026-12-17)
- **Measured:** the cost of the Design page end to end in gpui (choice
  list, skill switches, Apply that previews then runs), apart from the
  foundation it sits on. Agent wall time, not counting a rate-limit pause.
- **Result:** one pass; about 0.6 h and about 530 changed lines for the
  page (`desktop/gpui/src/category.rs` 393 with its unit test, the Home
  link and Home button in `ui.rs`, the `ui.rs` test, two screenshot
  states, four labels). The foundation was about 0.5 h and about 610 net
  lines (the typed contract in `model.rs`, `Cli::json`/`preview`, the
  golden and stderr tests). One build error on the way (gpui's `test`
  macro shadows `#[test]` under a glob import). gpui-component's `Radio`,
  `Switch` and `Button` covered every control; none was built by hand.
- **After merging 04:** replacing the `stack set` stand-in with the
  `stack apply --changes -` batch (stdin in `Cli`, the intent types in
  `model.rs`, intent labels on the page) took one more short pass and about
  90 changed lines; it belongs to the foundation, not to W2's comparison.
- **Ratio against W2 (2026-12-19):** gpui to web is about 0.75 in time and
  0.87 in lines. W2's page took about 0.8 h of wall time (first line to
  final shots, on a machine at load 60 to 100, so the time is soft) and
  about 610 lines: `category.tsx` 327, `compare.tsx` 104, `lib/category.ts`
  70, `skill-row.tsx` 54, labels and wiring about 55. W2's page does more
  than the spike's: Compare, needs, notes with fixes, and the whole-source
  list. Left out of both: the CLI additions, tests and docs.
- **Feeds:** H2; G1 to G5.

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
| SKILL.md route | 05a1 | **Ran 2026-12-17, see R7: 47/52 unique and matching, 5 ambiguous (identical SKILL.md), raw 100% 200; D2 amended by B05a1-1.** Does tree plus frontmatter-name match find the same folder as a real install's `skillPath`, for every curated offer? | 100% match on the curated sources; a raw fetch of each path returns 200 | use the `skills add -p` fallback (D2), record it, H2 |
| Dialogs and palette under CSP | 05a2 | Do shadcn Dialog, Sheet and a command palette render and focus-trap with `style-src 'self'` and no inline styles? | no CSP violation in the console; keyboard works | fall back to shadcn Dialog plus a plain listbox |
| PATH from a desktop launch (run 2026-12-17, see R9) | 05a3 | What PATH does the Tauri window's CLI child see when launched from the desktop menu, and can `locate()` find a user-installed tool? | the observed PATH recorded per OS available | word `cantCheck` for a desktop PATH; no login-shell lookup |

| SKILL.md route | 05a1 | Does tree plus frontmatter-name match find the same folder as a real install's `skillPath`, for every curated offer? | 100% match on the curated sources; a raw fetch of each path returns 200 | use the `skills add -p` fallback (D2), record it, H2 |
| Dialogs and palette under CSP | 05a2 | Do shadcn Dialog, Sheet and a command palette render and focus-trap with `style-src 'self'` and no inline styles? | no CSP violation in the console; keyboard works (ran 2026-12-17: passed in Chromium; CSP and keyboard passed in WebKitGTK, R8) | fall back to shadcn Dialog plus a plain listbox |
| PATH from a desktop launch | 05a3 | What PATH does the Tauri window's CLI child see when launched from the desktop menu, and can `locate()` find a user-installed tool? | the observed PATH recorded per OS available | word `cantCheck` for a desktop PATH; no login-shell lookup |
| gpui budget | G0 | What does one category page end to end cost in gpui against W2? | ≤ 2.5× | H2: the human may move gpui to a second wave |
