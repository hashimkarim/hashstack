# Research (checked 2026-12-15)

Probes ran under a throwaway HOME, never the real profile. Upstream repos were
read at the commits named here. The probe outputs are recorded as test
fixtures ([probes](assets/probes.md)); what follows is the evidence the
design rests on.

## skills CLI (`skills@1.11.0`, pinned as `SKILLS_CLI` in `src/skills-cli.ts`)

Source: [vercel-labs/skills v1.11.0](https://github.com/vercel-labs/skills/releases/tag/v1.11.0).

- **`add`:**
  - Flags: `-g`, `-p`, `-a`, `-s` (repeatable; names or globs), `-l/--list`,
    `-y`, `--copy`, `--rename`, `--json` (needs `-y`), `--no-lockfile`,
    `--exclude`, `--gitignore`/`--no-gitignore`, `--bypass-audit`.
  - **`-l` with `--json` is refused**: "The --json flag cannot be combined
    with --list."
- **`-s` matches the frontmatter name**, not the folder. `-s generate-design`
  was skipped without an error; `-s 'stitch::generate-design'` installed it
  into the folder `stitch-generate-design`. The lockfile key is the raw name.
  Today's `runInstall` missing-check and `scripts/check-pins.ts`
  (`path.split("/").at(-2)`) both assume folder = name, which is wrong here.
- **`list -g --json`** returns `[{name, path, scope, agents[], source,
  sourceUrl, sourceType, renamedFrom, status: tracked|untracked|missing}]`.
  It is an npx spawn, too slow for `status`, so hashstack scans the disk
  itself. ([list.ts](https://github.com/vercel-labs/skills/blob/v1.11.0/src/commands/list.ts))
- **Global lockfile** `~/.agents/.skill-lock.json` (or under `$XDG_STATE_HOME/skills/`):
  `{version: 3, dismissed, lastSelectedAgents, skills: {<name>: {source,
  sourceType, sourceUrl, ref, commit, skillPath, skillFolderHash, installedAt,
  updatedAt}}}`. ([global.ts](https://github.com/vercel-labs/skills/blob/v1.11.0/src/lock/global.ts))
- **Moving a skill folder away is undone by `skills update -g -y`**, which
  reinstalled it at the locked ref, not at upstream HEAD (re-probed with `dzhng/skills` HEAD ahead of the pin: the commit stayed at the pin).
- **`skills remove -g <name>` deletes same-name folders in other agents'
  roots**, links or not. A probe put independent real folders at
  `~/.gemini/skills/<name>` and `~/.cursor/skills/<name>`; `remove` deleted
  both (`~/.codex/skills/<name>` survived, because Codex reads
  `~/.agents/skills`). The drafts' park recipe (move, then `remove`) is
  therefore unsafe.
- **Recipe that keeps it parked:** move the folder and take its entry out of
  `~/.agents/.skill-lock.json`. `update -g` then ignores it, and the
  same-name folders are untouched. Moving it back and restoring the entry
  makes it tracked again; `ls -g` lists it with its source.
  ([remove.ts](https://github.com/vercel-labs/skills/blob/v1.11.0/src/commands/remove.ts))
- **`add -p`** has no path flag; run it with `cwd` set to the project. It
  creates:
  - `./.agents/skills/<dir>`
  - `./.claude/skills/<dir>` as a link to it
  - `./skills-lock.json` (v2)

  The global lock is untouched, and `.gitignore` wasn't changed. Pass
  `--no-gitignore` anyway. `-p` doesn't sandbox the environment, so tests also
  isolate HOME and the XDG variables.
  ([local lock](https://github.com/vercel-labs/skills/blob/v1.11.0/src/lock/local.ts))
- **Audits:** `add` and `update` print skills.sh audit verdicts (Snyk,
  Socket). Show them; never pass `--bypass-audit`.
- **Test leak:** the old test helper didn't unset `XDG_STATE_HOME`, so a
  test could write the real lockfile. The tests' `isolatedEnv()` unsets it and also clears `XDG_CONFIG_HOME`, `XDG_CACHE_HOME` and `XDG_DATA_HOME`: all three are set in a desktop session.

## Where agents read skills

| Agent | User roots | Project roots | Confidence |
|---|---|---|---|
| Claude Code | `~/.claude/skills`; enabled plugins' `skills/`; `~/.claude/skills/synced/`. A folder with `.claude-plugin/plugin.json` under `~/.claude/skills` loads as a plugin. | `.claude/skills` up to the repo root | documented ([skills](https://code.claude.com/docs/en/skills), [plugin loading](https://code.claude.com/docs/en/plugins/loading)) |
| Codex | `~/.agents/skills`, `/etc/codex/skills`; `~/.codex/skills` used on this machine | `.agents/skills` from cwd up to the repo root | documented, plus `~/.codex/skills` unconfirmed ([guide](https://learn.chatgpt.com/docs/build-skills), [source](https://github.com/openai/codex/blob/main/codex-rs/ext/skills/src/host_roots.rs)) |
| Gemini CLI | `~/.gemini/skills`, `~/.agents/skills` | `.gemini/skills`, `.agents/skills` | documented, and confirmed by probe for both user roots ([skills](https://geminicli.com/docs/cli/skills/), [probes](assets/probes.md)) |
| Antigravity | `~/.gemini/config/skills`, `~/.agents/skills`; the CLI also reads `~/.gemini/antigravity-cli/skills` and `~/.gemini/skills` | `.agents/skills` | documented, but disputed by the skills CLI's agent table ([docs](https://antigravity.google/docs/skills/)) |
| Cursor | `~/.cursor/skills`, `~/.agents/skills`; may also read Claude's and Codex's folders | `.agents/skills`, `.cursor/skills` | unconfirmed: the docs URL now redirects to a page titled "Grok Build" |

A detected agent doesn't prove a running session loaded a skill. Parking takes
effect for **new sessions**; a running one may keep what it already loaded.

## Claude Code plugins (Claude Code 2.1.346 on this machine)

- **Commands:** `claude plugin list [--json]`, `enable`, `disable [-s scope]`,
  `install`, `uninstall`, `update`, `details <name>`, `marketplace`,
  `validate`, `prune`. `list --json` returns `[{id, version, scope, enabled,
  installPath, installedAt, lastUpdated, projectEnabled}]`.
  ([CLI reference](https://code.claude.com/docs/en/plugins/cli-reference))
- **On disk:**
  - `~/.claude/plugins/cache/<marketplace>/<plugin>/<version>/skills/<skill>/SKILL.md`
  - `installed_plugins.json` (v2)
  - `enabledPlugins` in `~/.claude/settings.json`
- **Updates:** an update writes a new `<version>/` folder. The old one is
  marked orphaned and deleted after 14 days. Auto-update is **on by default**
  for the official marketplace. **A skill parked inside a plugin comes back on
  the next plugin update**, so park is keyed by `(plugin, skill)` and drift is
  detected and re-parked on apply.
- **No per-skill switch:** `skillOverrides` doesn't apply to plugin skills
  ("Manage those through /plugin"), so moving the skill's folder is the only
  per-skill switch. Manifest-declared skill paths and root `SKILL.md` exist
  too; `skillDirs` in `src/inventory.ts` handles them, from the docs (unprobed).
  ([manifest reference](https://code.claude.com/docs/en/plugins/manifest-reference))

## Design sources

| Source | Commit read | Licence | What's there | Requirements |
|---|---|---|---|---|
| [anthropics/skills](https://github.com/anthropics/skills/tree/c82f95bc9d46711013adb11f692bcd915f559ce0/skills/frontend-design) `skills/frontend-design` | `c82f95bc9d46` | Apache-2.0 (per-skill `LICENSE.txt`) | The same skill as the Claude plugin, installable for every agent | none |
| [heydamir/unslop](https://github.com/heydamir/unslop/blob/896748a3220f50b16070b065941d9abba9e9b4f3/README.md) | `896748a3220f` | CC-BY-4.0 | `skills/unslop`, installs via the skills CLI (probed) | optional story-video mode needs Playwright and ffmpeg |
| [nexu-io/open-design](https://github.com/nexu-io/open-design/blob/b7b1fc18b5e15c70f8fc50b183a04c4325bcea8b/skills/README.md) | `b7b1fc18b5e1` | Apache-2.0, with per-skill exceptions | 562 `SKILL.md` files: 169 `skills/`, 115 `design-templates/`, about 272 plugin examples; the CLI's `-l` sees 170 | several originals assume the Open Design app or daemon |
| [meta/astryx](https://github.com/meta/astryx/blob/a04378dd5aeb1db79ed529207b18e926e90ade8a/plugins/astryx/skills/astryx/SKILL.md) | `a04378dd5aeb` | MIT | One skill that points the agent at the Astryx CLI; wrapped in `astryx-managed` markers | Astryx CLI (`npm i -g @astryxdesign/cli`); may rewrite its own skill |
| [nextlevelbuilder/ui-ux-pro-max-skill](https://github.com/nextlevelbuilder/ui-ux-pro-max-skill/tree/8b1c52645dde6310ec1e2635b26ee59cd54a28c1/.claude/skills/ui-ux-pro-max) | `8b1c52645dde` | MIT | 7 skills in `.claude/skills/`, 6 of them duplicated in `cli/assets/skills/`; CSV data | Python 3 |
| [google-labs-code/stitch-skills](https://github.com/google-labs-code/stitch-skills/tree/953d8f86cb1d19517afc93350e376b56778ee73e/plugins) | `953d8f86cb1d` | Apache-2.0 | 16 skills named `stitch::…` | Stitch MCP server and an API key, set up in the agent; hashstack stores nothing |

**open-design's 169 `skills/` entries** (heuristic: frontmatter `od.upstream`,
file count, body; the drafts' counts vary by about 5):

- **About 90 are stubs** that point elsewhere ("This catalogue entry advertises
  the skill in OpenDesign…"). Never offer them.
- **About 55 are copies or adaptations** of other repos: taste-skill, gsap,
  Emil Kowalski's skills, impeccable, anthropics' frontend-design. If wanted,
  offer them **from their real upstream**, pinned there.
- **About 25 are original.** 11 of those are templates tied to the app's
  preview. Candidates for the curated subset, then read at the pin (see Curation):
  - `design-brief`
  - `reference-design-contract`
  - `research-decision-room`
  - `release-notes-one-pager`
  - `pptx-html-fidelity-audit`
  - `pr-feedback-quality-gate`
  - `brand-extract` (uses the app's browser; likely excluded)

**Name collisions across sources:** `frontend-design`, `design-md`,
`enhance-prompt` and `ui-ux-pro-max` each appear in two or more repos.

## Other categories (carried over; see Curation)

- **Coding workflow:** `dzhng/skills` at today's pin.
- **Hardware:**
  [aklofas/kicad-happy](https://github.com/aklofas/kicad-happy/tree/6b9767e19979cdef91631573753b1547efdbeab9/skills),
  and [wokwi/skills](https://github.com/wokwi/skills/tree/9088be33feac37f19150ae8ed1c29632a5aec7b7/skills)
  as an alternative with a tooling requirement.
- **Academic:**
  [hashimkarim/thesis-skills](https://github.com/hashimkarim/thesis-skills/tree/03007f9e349b8c27bd0d211fe665cc9bd0e38494).
- **Scraping:** the
  [Scrapling agent skill](https://github.com/D4Vinci/Scrapling/tree/47eb841fe5c8873d629f9dc5b5a09dddedc0f259/agent-skill),
  if it validates.
- **Release:** stays "coming soon".

## Curation (read at the pins)

What `stack/manifest.json` offers, and why. Listings are recorded in
`tests/fixtures/stack/upstream/`; re-read a source with
`node scripts/curate.ts <owner/repo> <sha>`.

- **open-design** offers `design-brief`, `reference-design-contract` and
  `pptx-html-fidelity-audit`: originals (no `upstream:` key) that write files
  without the app. Excluded: `research-decision-room` and
  `release-notes-one-pager` (they end in the app's `<artifact>` wrapper and
  assume its "active DESIGN.md"), `pr-feedback-quality-gate` (Open Design's
  own contributor workflow), `brand-extract` (drives the app's browser and
  daemon). The 144 entries with an `upstream:` key are copies; offer those
  from their real upstream if ever wanted.
- **kicad-happy** installs through the skills CLI (11 skills). Every skill
  except `kicad` and `datasheets` reaches those two through a shared skills
  folder, so every preset includes both. Distributor skills other than LCSC
  need an API key.
- **wokwi/skills** installs (4 skills); needs `wokwi-cli` and ESP-IDF, and
  `verify-esp-idf-build` needs `WOKWI_CLI_TOKEN`.
- **thesis-skills** installs (7 skills); `install.py` only copies the same
  folders. PDF conversion needs Python 3.10+ and `uvx`.
- **Scrapling** installs its agent skill `scrapling-official` from
  `agent-skill/`; needs Python 3.10+ and the `scrapling` package.
- **embedded-debugger-mcp** stays a manual source (an MCP server).
- **ui-ux-pro-max:** the preset is `ui-ux-pro-max` alone (Python 3 only).
  `design-system`, `ui-styling` and `banner-design` are offered for Custom.
  `slides` needs `design-system` beside it and `design` needs image-API keys,
  so neither is offered.
- **Stitch:** the preset is the six skills that work through the Stitch MCP
  server and need each other (`generate-design`, `manage-design-system`,
  `design-md`, `enhance-prompt`, `stitch-loop`, `react-components`). Setup:
  [Stitch MCP](https://stitch.withgoogle.com/docs/mcp/setup/).
- **Licences:** every source has a root licence file except
  anthropics/skills, which has one per skill (`skills/frontend-design/LICENSE.txt`).
- **Name collisions** among *offered* skills: none. Every upstream collision
  involves open-design's copies (`frontend-design`, `design-md`,
  `enhance-prompt`, `ui-ux-pro-max`, `remotion`, `shadcn-ui`, `stitch-loop`,
  `slides`, and nine anthropics skills), which only show-all could pick. The
  selection resolver warns about those by folder.
