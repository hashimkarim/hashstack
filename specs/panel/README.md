# Panel: the calm control panel, gpui parity and one vocabulary

Build mockup C2's design for the web panel, bring the gpui app to the same
feature set, close the CLI and panel gaps in both directions, and rename
everything to one plain vocabulary, with the CLI owning every rule, label
and step.

## Next Agent Prompt

**Status (2026-12-15):** the spec is written; nothing is built. The words
table, data contracts, decisions ledger, research and every slice file
exist. Slice 00 still needs its before shots, the superseded-names line in
the closed spec, and checkpoint H1.

**Your next pickup is [slice 00](slices/00-spec-and-before-shots.md),
step 1** (before shots). Then run H1 (non-blocking), then 01, then 02.

Warnings before you start:

- **02 is serial and atomic.** Don't start any other slice while it is
  open; every parallel slice depends on the new names.
- **The web lane (W1a to W6e) lands together** (D30). W1a deletes the old
  pages, so build the lane on one branch and land it on `main` when W6e is
  done. CI doesn't run on a branch without a pull request: run the
  standing gates locally per slice and say so.
- **Client behaviour is tested in the Tauri e2e** (W1a decides the request
  log); `web/` has no test runner and none is added.
- **Firewalls** (below) bind every slice. The ones that bite: never call
  `skills remove`; never write `~/.claude/settings.json`,
  `installed_plugins.json` or marketplaces; managed skills never move past
  the manifest pin; tests use `isolatedEnv()`/`fakeBin()` and never touch
  the real HOME; CSP `style-src 'self'` never relaxed; SKILL.md is plain
  text only; the CLI keeps zero runtime dependencies.
- **Network:** the only new runtime fetches go through `src/fetch.ts`'s
  allowlist (06). `update --check` uses external tools, not fetch (08).
- **Publishing:** only when the user says "push to main", after H5.

Global TODO (check off as each slice lands; each line points at its file):

- [ ] [00](slices/00-spec-and-before-shots.md) spec, words, contracts, before shots, H1
- [ ] [01](slices/01-contract-and-goldens.md) contract types and generated goldens
- [ ] [02](slices/02-rename-cutover.md) hard rename cutover
- [ ] [03a](slices/03a-every-write-previews.md) every write previews; server enforces
- [ ] [03b](slices/03b-restore-skips-claude-settings.md) restore never writes `~/.claude/settings.json`
- [ ] [04](slices/04-batch-changes.md) batch changes (`stack apply --changes`)
- [ ] [05a1](slices/05a1-spike-skill-md-route.md) spike: SKILL.md route (H2)
- [ ] [05a2](slices/05a2-spike-dialogs-under-csp.md) spike: dialogs and palette under the CSP
- [ ] [05a3](slices/05a3-spike-desktop-path.md) spike: desktop-launch PATH
- [ ] [05b1](slices/05b1-manifest-path-about-check.md) manifest: offer path, preset about, requires.check
- [ ] [05b2](slices/05b2-curated-summaries.md) curated summaries (H3)
- [ ] [06](slices/06-describe-and-reader.md) describe and read any skill
- [ ] [07a](slices/07a-health-read.md) health read, local attention kinds
- [ ] [07b](slices/07b-needs-met.md) needs met
- [ ] [07c](slices/07c-plugin-facts.md) Claude plugin facts
- [ ] [08](slices/08-cli-gap-commands.md) CLI gap commands
- [ ] [09](slices/09-conflicts-on-cards.md) conflict indicators with fixes
- [ ] [G0](slices/G0-gpui-foundation.md) gpui foundation and budget spike (H2)
- [ ] [W1a](slices/W1a-shell.md) new shell and e2e rewrite
- [ ] [W1b](slices/W1b-home.md) Home (H4)
- [ ] [W2](slices/W2-category-page.md) category page (H4)
- [ ] [W3](slices/W3-drawer-and-apply.md) unsaved-changes drawer and Apply
- [ ] [W4a](slices/W4a-details-view.md) skill details view
- [ ] [W4b](slices/W4b-all-skills.md) All skills
- [ ] [W4c](slices/W4c-plugins-and-connected-apps.md) Claude plugins and Connected apps
- [ ] [W5](slices/W5-search-palette.md) search palette (Ctrl K)
- [ ] [W6a](slices/W6a-agents-and-rules.md) agents and rules
- [ ] [W6b](slices/W6b-profiles-and-projects.md) profiles, projects, Try
- [ ] [W6c](slices/W6c-deploy-targets.md) deploy targets
- [ ] [W6d](slices/W6d-setup.md) first-run setup
- [ ] [W6e](slices/W6e-updates.md) updates and the health check
- [ ] [G1](slices/G1-home.md) gpui Home
- [ ] [G2a](slices/G2a-category-page.md) gpui category page (H4)
- [ ] [G2b](slices/G2b-drawer.md) gpui drawer
- [ ] [G3a](slices/G3a-details-view.md) gpui details view
- [ ] [G3b](slices/G3b-all-skills.md) gpui All skills
- [ ] [G3c](slices/G3c-plugins-and-connected-apps.md) gpui plugins and Connected apps
- [ ] [G4a](slices/G4a-agents-and-rules.md) gpui agents and rules
- [ ] [G4b](slices/G4b-profiles-and-projects.md) gpui profiles, projects, Try
- [ ] [G4c](slices/G4c-deploy-targets.md) gpui deploy targets
- [ ] [G4d](slices/G4d-setup.md) gpui first-run setup
- [ ] [G4e](slices/G4e-updates.md) gpui updates and health
- [ ] [10](slices/10-parity-gate.md) cross-surface parity gate, H5, close-spec

**Before you end your pass, update this section:** the status line and
date, the next pickup point, any new warning, the checkboxes, and any
decision you had to make (append it to [decisions.md](decisions.md) under
"Added during the build"). If a slice started changing unrelated
variables, stop, reslice it here first, and point the pickup at the first
new slice.

## Context

hashstack is a zero-runtime-dependency TypeScript CLI (Node ≥ 22.20, type
stripping, flat `src/`). `hashstack ui` serves a Vite + React + Tailwind +
shadcn panel from `web/`, built into the committed `src/ui/` and served
by `src/ui.ts` on 127.0.0.1 with a launch token; every action shells out to
the CLI. `desktop/tauri` wraps the panel; `desktop/gpui` is a native Rust
app that reads `status --json` and covers a small subset today.

The previous feature (categories, presets, explorer, disable/enable,
plugins, profiles, compare/try, update) is closed. Its rationale record is
[specs/done/stack/README.md](../done/stack/README.md) with
[data.md](../done/stack/data.md) and
[decisions.md](../done/stack/decisions.md). **Its invariants still bind**
(read "Principles and invariants" there); its old names are superseded by
[words.md](words.md).

Inputs: [inventory.md](inventory.md) (every capability, where it surfaces,
the gaps, and at the end the gap-to-slice table) and
[visualizations/mockup-c2.html](visualizations/mockup-c2.html) (the target;
its header comment holds the idea and the glossary that became words.md).

### What the user decided (binding)

1. Build mockup C2: Home (ruler by owner, "Needs your attention" with one
   fix each, agents with one status, category tiles); category pages with
   presets as a calm vertical list including "Pick my own" and "Off";
   Compare as an optional dialog; skills grouped by source with Enable all
   / Disable all and one switch per skill; a details view with the full
   SKILL.md as plain text; Ctrl K search; an unsaved-changes drawer whose
   Apply shows numbered steps. Less dense than mockups A and B.
2. Scope: web panel, gpui and CLI. gpui reaches the panel's feature set;
   CLI-only gaps get panel surfaces; panel-only capabilities get CLI
   equivalents where missing.
3. One common vocabulary everywhere, with the CLI renamed to match. No
   backward compatibility, no aliases, no migrations.
4. Descriptions read live from upstream at the pin, cached per commit,
   plus curated summaries written at curate time and committed; full
   SKILL.md readable before install and while disabled.
5. Every writing action shows its steps and asks first.
6. Conflict indicators with fixes where the user is choosing.
7. Home's attention list needs checks the CLI doesn't run today.

### Files in this folder

| File | Holds |
|---|---|
| [words.md](words.md) | the words table: UI labels and every CLI, JSON, on-disk and code rename |
| [data.md](data.md) | the JSON contracts and data shapes (docs first) |
| [decisions.md](decisions.md) | the decisions ledger, alternatives that lost, decisions added during the build |
| [research.md](research.md) | probe facts, findings from the code, spikes still to run |
| [inventory.md](inventory.md) | the capability inventory and the gap-to-slice table |
| [slices/](slices/) | one file per slice |
| [visualizations/](visualizations/) | the mockups (see "Visual provenance") |
| assets/ | before shots, targets, slice shots (slice 00 creates them) |

## Slice graph

```
00 spec + before shots ──► 01 contract + goldens ──► 02 rename (serial, atomic)

After 02, in parallel:
  03a previews          03b restore exclusion      04 batch changes
  05a1 SKILL.md spike   05a2 dialogs/CSP spike     05a3 desktop PATH spike
  07a health (local)    08 CLI gap commands        G0 gpui foundation

Chains:
  05a1 ──► 05b1 manifest fields ──► 05b2 summaries (H3) ──► 06 describe + reader
  07a ──► 07b needs met      (also needs 05b1, 05a3)
  07a ──► 07c plugin facts
  06 + 07c ──► 09 conflicts on cards

Web lane (one branch, lands together):
  W1a shell [02, 05a2] ──► W1b Home [07a; 07b, 07c fill in]
  W2 category [W1a, 04, 06, 09, 07b]        W3 drawer [W1a, 04, 03a]
  W4a details [W1a, 06] ──► W4b All skills [04, 08, 09]
  W4c plugins + apps [W2, 04, 07c]          W5 palette [W1a, 05a2, 08]
  W6a agents/rules [W1a, 03a, 03b, 08]      W6b profiles [W1a, 03a, 08]
  W6c deploy [W1a, 03a, 08]                 W6d setup [W3, 03a]
  W6e updates [W1a, 07a, 08]

gpui lane (each after G0 and its web twin):
  G1←W1b  G2a←W2  G2b←W3  G3a←W4a  G3b←W4b  G3c←W4c  G4a..G4e←W6a..W6e

10 parity gate [everything] ──► H5 ──► close-spec
```

**Runs in parallel after 02:** 03a, 03b, 04, 05a1, 05a2, 05a3, 07a, 08,
G0. Then 05b1→05b2→06 and 07b, 07c in their chains. In the web lane, once
W1a and W1b exist, W2, W3, W4a, W5 and W6a, W6b, W6c, W6e can proceed in
parallel as their CLI dependencies land; W4b waits for W4a, W4c for W2,
W6d for W3. Each gpui
slice can run beside the next web slice.

### Splits and merges versus the synthesis

The synthesis graph had 00 to 10, G0 to G4 and W1 to W6. Split here
because each hid more than one seam, owning module or crop:

| Synthesis slice | Split into | Why |
|---|---|---|
| 03 | 03a, 03b | the restore exclusion is a different module (`src/profiles.ts`) and test |
| 05a | 05a1, 05a2, 05a3 | three unrelated spikes with different verdicts |
| 05b | 05b1, 05b2 | manifest fields vs a new file with a human review (H3) |
| 07 | 07a, 07b, 07c | health seam vs `needs.ts` vs the only part that starts `claude` |
| W1 | W1a, W1b | shell frame and Home are two visual variables |
| W4 | W4a, W4b, W4c | details, All skills, and plugins/apps are three pages and crops |
| W6 | W6a to W6e | five pages with five targets |
| G2, G3, G4 | G2a/b, G3a/b/c, G4a to e | follow their web twins' splits |

Nothing was merged. Slice 08 stays one slice: one seam (the command
table), rows of the same kind in one test file.

## One owner per seam

| Seam | Owner | Created in | Replaces |
|---|---|---|---|
| `src/words.ts` (labels) + generated `desktop/gpui/src/words.rs` | `src/words.ts`, generator `scripts/words.ts` | 02 | web `AGENT_NAMES`, `RULES_TEXT`; gpui `agent_label`, `rules_label`, `confirm_text` strings |
| `src/contract.ts` (wire types) | `src/contract.ts` | 01 | hand-copied types in `web/src/lib/hashstack.ts` |
| `src/actions.ts` (action allowlist) | `src/actions.ts` | 03a | `planAction` in `src/ui.ts` |
| `src/steps.ts` (step text) | `src/steps.ts` | 03a | `preview()` in `src/stack-state.ts`, `lines`/`order` |
| `src/changes.ts` (intents) | `src/changes.ts` | 04 | `stack pick` resolving on its own |
| `src/describe.ts` (description and text) | `src/describe.ts` | 06 | `cmdSkillShow`'s body |
| `src/fetch.ts` (network) | `src/fetch.ts` | 06 | – (first runtime fetch) |
| `src/health.ts` (attention) | `src/health.ts` | 07a | `cmdDoctor` |
| `src/needs.ts` (needs met, PATH lookup) | `src/needs.ts` | 07b | `locate()` in `src/cli.ts` |
| `stack/summaries.json` | parse `src/manifest.ts`, load `src/stack-files.ts` | 05b2 | – |
| golden fixtures | `tests/panel-fixture.ts` + `tests/panel-contract.test.ts` | 01 | `desktop/gpui/tests/fixtures/state.json` |
| client unsaved store | `web/src/lib/unsaved.ts`; gpui `unsaved.rs` | W1a; G1 | – |
| confirm with steps | `web/src/components/confirm-steps.tsx`; gpui `confirm.rs` | W1a; G1 | `overlays.tsx` confirm |
| skill row | `web/src/components/skill-row.tsx` | W2 | the old card checklist rows |
| rule text | `hashstack rules show` | 08 | – (no file reads in the server) |
| similarity | the near-duplicate function in `src/inventory.ts` | 09 (input widened) | – (no second copy for listings) |

## Invariants

- **Reads as designed today, not tacked on.** Every slice leaves the code
  in the shape it would have if designed with this feature from the start:
  one owner per concept (table above), no parallel abstraction, no
  compatibility layer, no old name kept beside a new one.
- **No transitional scaffolding unless named with its removal slice.**
  The only named ones: G0's `stack set` stand-in on the spike page
  (removed in G2a); the web lane's missing pages between W1a and W6e
  (never on `main`: the lane lands together).
- **The CLI owns every rule, label and step.** Web and gpui render JSON
  and send intents or actions; neither computes selection, ownership,
  conflicts, tokens or confirmation prose.
- **`status --json` stays fast and never starts `claude`, never fetches.**
  Claude- and PATH-dependent facts come from `health --json` after first
  paint.
- **Every write previews.** `--dry-run --json` prints one `Steps` and
  changes nothing; the server refuses an action without its preview.
- **One batch path.** Choices and switches become intents; one
  `stack apply --changes` resolves them under one lock with one config
  write.
- **The closed spec's invariants** (never `skills remove`, nothing
  installed over another skill, apply disables only what it owns, one
  writer at a time, atomic JSON writes, no secrets stored, rule wiring is
  a firewall) still bind.
- Docs first: a contract changes in [data.md](data.md) or
  [words.md](words.md) before the code.

## Firewalls

- Never call `skills remove`. Never write `~/.claude/settings.json`,
  `installed_plugins.json` or marketplaces; plugins switch only through
  `claude plugin`. Managed skills never move past the manifest pin.
- Tests use `isolatedEnv()`/`fakeBin()` and never touch the real HOME; no
  test reaches the network (`tests/fetch.test.ts` guard from 06).
- CSP `style-src 'self'` is never relaxed; no inline styles. SKILL.md is
  never rendered as HTML.
- The panel only runs the CLI; it never re-implements rules.
- `BACKED_UP` in `src/profiles.ts` is unchanged (03b changes `restore()`,
  not the list).
- Secrets are never stored or read; requirements are a name and a docs
  link, plus a program check (07b) that never reads env vars.
- Zero runtime dependencies for the CLI.
- No backward compatibility, aliases or migrations.

## Standing gates (every slice)

- `node --test "tests/*.test.ts"` on Node 22.20, 24 and 26 (CI `test` job).
- Panel freshness: the committed `src/ui/` matches a fresh `web/` build
  (CI `panel` job).
- gpui: `cargo test --locked --lib --test model --test cli --test ui` in
  `desktop/gpui`; Tauri: `cargo test --locked` and
  `xvfb-run -a node test/e2e.ts` in `desktop/tauri` (CI `desktop` job).
- From 01: golden freshness (`HASHSTACK_UPDATE_GOLDEN=1`, then no diff).
- From 02: `tests/words.test.ts` (forbidden words) and the generated
  `words.rs` freshness diff.
- **Visual slices, in this order:** before/after shots at 1400 px dark and
  light and 400 px (gpui: 1400 px dark and light, local only, no GPU in CI,
  declared); the compare-screenshots skill against the before shot or the
  mockup C2 target, with the slice's variable and crop/mask; then an
  **unprimed screenshot-critique as the last check** before the slice is
  accepted. Permitted differences against mockup C2: decisions D20 to D23.
- Proof of done names the command and where it ran; CI is the arbiter.
- After each slice: a code-review pass on its diff.
- The private-name check over this folder stays empty: a case-insensitive
  whole-word grep of `specs/panel` for the maintainer's private repository
  names. The list is kept outside this public repo; ask the maintainer
  for it rather than writing the names here.

## Review map

| Checkpoint | After | What the human sees | Blocking? |
|---|---|---|---|
| H1 | 00 | words.md, decisions ledger, mockup C2 | no: defaults proceed after ~5 min |
| H2 | 05a1; G0 (when W2 lands) | SKILL.md route table (R7); gpui cost ratio (R10) | no: evidence decides |
| H3 | 05b2 | the filled `stack/summaries.json` | only for committing the summaries text |
| H4 | W1b, W2, G2a | shots via preview-shots, with compare and critique results | no |
| H5 | 10 | blast radius (below), then "push to main" | yes: publishing is outward-facing |

Every non-blocking checkpoint: open the shots with the preview-shots skill
(if it isn't installed, open them with the system viewer, such as
`xdg-open`, and close them afterwards), wait about 5 minutes, and if the user is silent decide on the evidence,
record the decision in decisions.md, close the previews, and continue.

## Blast radius (for H5)

What triggers the code: every `hashstack` command (renamed CLI, config v3),
the panel, both desktop apps. Worst case if wrong once live: a user's
existing config and disabled store read as empty after the upgrade (by
design, with a notice; nothing is deleted), so the next apply could
reinstall or re-enable skills they had turned off; and a wrong preview
could under-describe a write. Mitigations: previews proven read-only by
test; the desired state is saved before any plan runs; the old store stays
on disk untouched.

## Known unknowns

- Whether every curated offer's SKILL.md path matches a real install
  (05a1; fallback named in D2).
- Whether the palette and dialog components work under the CSP in the
  Tauri webview (05a2; fallback named).
- What PATH a desktop-launched app sees on each OS (05a3); macOS and
  Windows may be unmeasured and declared so.
- gpui parity cost (G0, H2).
- `claude plugin list --json` cost on a real profile with many plugins
  (R3 measured an empty one; 07c may need a per-session cache).
- Whether "Similar to X" is noisy on real listings (09).
- How many skills lack a usable description (05b2's candidate count).

## Visual provenance

| File | Role |
|---|---|
| [mockup-c2.html](visualizations/mockup-c2.html) | **the target.** Direction C, revision 2: overview then focus, calmer; its header comment holds the idea, the trade-offs and the glossary that became words.md |
| [mockup-c.html](visualizations/mockup-c.html) | rejected: the earlier version of C; its side-by-side presets grid was rejected ("the presets UI is ass") and became C2's vertical choice list plus an optional Compare dialog |
| [mockup-a.html](visualizations/mockup-a.html) | rejected: too dense |
| [mockup-b.html](visualizations/mockup-b.html) | rejected: too dense |

The mockups' staged data (a plugin update that re-enabled a skill, two
updates, an unfinished apply, a "can't both be on" pair) is illustrative;
slices judge against real scenario data, with D20 to D23 as permitted
differences. The deploy-target example name in all four mockups was
changed to "home-server" when the spec was written, to keep private names
out of the public repo; nothing else in them changed.

Before shots, targets and slice shots live in `assets/` (`before/`,
`target/`, `shots/<slice>/`), created by slice 00 and each visual slice.
