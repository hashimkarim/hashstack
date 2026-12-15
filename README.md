<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/header-dark.svg">
    <img src="assets/header-light.svg" width="100%" alt="hashstack — curated agent stack: tiny core, skills by category, install never fork">
  </picture>
</p>

<p>
  <a href="LICENSE"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/badges/license-dark.svg"><img alt="license: MIT" src="assets/badges/license-light.svg"></picture></a>
  <a href="package.json"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/badges/node-dark.svg"><img alt="node: >=22.20" src="assets/badges/node-light.svg"></picture></a>
  <a href="package.json"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/badges/deps-dark.svg"><img alt="dependencies: 0" src="assets/badges/deps-light.svg"></picture></a>
  <a href="stack/manifest.json"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/badges/categories-dark.svg"><img alt="categories: 6" src="assets/badges/categories-light.svg"></picture></a>
</p>

<sub>Banner and badges are generated — edit `BADGES` in [scripts/badges.ts](scripts/badges.ts) and rerun when a fact changes.</sub>

A curated starting point for working with AI coding agents (Claude Code,
Codex, Gemini CLI) — one short rulebook that loads everywhere, plus skills
chosen by category for what you actually do. Keep it as-is, or customize it
in an overlay that updates never touch.

## Why

Installing every popular skill collection buries your agent in noise: every
skill's description loads into every session. hashstack takes the opposite
bet:

1. **Tiny always-on core.** [core/AGENTS.md](core/AGENTS.md) (~80 lines):
   proof-of-done discipline, surgical changes, when to ask vs proceed.
   That's the only thing every session pays for. The core is owned by
   [hstack-core](https://github.com/hashimkarim/hstack-core) and pinned
   here as a snapshot.
2. **Skills by category, off until you choose.** Design, coding workflow,
   hardware/PCB, academic writing, web scraping. In each one pick a curated
   preset, tick single skills, or leave it off; a skill you turn off is
   parked, not deleted. `hashstack status` shows the token cost of what's on.
3. **Install, never fork.** Third-party suites are installed from their
   upstream repos, with credit — pinned to a reviewed commit and limited to
   the curated skills, not the whole repo. Updates arrive when the curated
   manifest moves its pins; a weekly CI check reports how far each pin has
   drifted and flags curated skills renamed upstream. Nothing is vendored.
4. **Your overlay survives updates.** Personal rules and overrides live in
   `~/.config/hashstack/overlay/`, never inside this repo.

## Install

Requires Node.js 22.20+ (the CLI is TypeScript, run natively — no build) and
at least one agent (e.g. [Claude Code](https://claude.com/claude-code)).

```sh
git clone https://github.com/hashimkarim/hashstack
cd hashstack && node src/cli.ts init
```

Not on npm yet. The package is ready for it: `npm pack` runs a
dependency-free build (Node's own type stripping) into `dist/`, because Node
won't run TypeScript from inside `node_modules`. A clone runs the source
directly and imports the core from the checkout, so `git pull` updates it.
An installed package can move (the npx cache does), so it copies the core to
`~/.config/hashstack/core/` and agents import that copy instead.

`init` detects your agents, wires the core rules in (with your confirmation),
asks what you work on, and sets each matching category to its recommended
preset. Nothing installs without a yes.

### Installing for someone (instructions for AI agents)

If a user asks you to set hashstack up for them, your shell has no terminal
for `init`'s questions: every prompt is printed and answered "no", and
nothing changes. So you ask the questions in the chat and run each step
with `--yes` once they agree. Offer them two ways:

**In the chat (CLI).**

1. Clone the repo as above, then run `node src/cli.ts status --json`. It is
   read-only. `agents` shows which agents were found and whether their rule
   files are wired. `stack.categories` lists each category with its
   `question`, `description`, its `presets` (one is `recommended`) and the
   skills each source offers.
2. Ask the user each category's `question` in your own words, and say which
   preset you'd pick. Tell them which rule files will get one line importing
   the core (one per detected agent, e.g. `~/.claude/CLAUDE.md`). Skip
   categories marked `comingSoon`.
3. With their go-ahead, run `node src/cli.ts rewire --yes` to wire the core,
   then `node src/cli.ts stack set <category> <preset> --yes` for each
   category they chose. Add `--dry-run` first to see the steps without
   changing anything.
4. `stack set` installs the preset's skills itself, through the pinned
   `npx skills add -g`. A preset that names a `manual` source only prints its
   steps. Show those steps to the user, and run them yourself only if they
   ask you to.
5. Finish with `node src/cli.ts status` and show them the context bill.

**In a window (GUI).** Run `node src/cli.ts ui` as a background process. It
opens the control panel in their browser and prints its address, a
`http://127.0.0.1:<port>/#t=<token>` URL. Give them that URL in case no
browser opened; on a remote machine use `--no-open` and forward the port.
They pick categories and connectors themselves. Stop the process when
they're done. The token is only valid for that run, so don't save it.

Either way: don't run `init --yes`, which says yes to every category. Don't
write to rule files by hand, and put no secrets in the chat (see
`hashstack secrets`).

## Commands

| Command | Does |
|---|---|
| `init` | Detect agents, wire core rules, interview, set categories to their recommended presets |
| `status` / `doctor` | Agents, each category's choice, your context bill, health (read-only) |
| `skills [--json] [--agent a] [--owner o] [--parked] [--dupes] [--behind]`, `skills show <id>` | Every skill any agent can see: who reads it, who owns it, what it costs, its duplicates, and whether it is behind its pin; `show` prints one skill's `SKILL.md` (read-only) |
| `skill update <id>` | Update one skill: a hashstack skill to the manifest's pin, your own through `skills update`, a plugin skill through `claude plugin update` ([below](#updating-skills)) |
| `projects`, `projects add <folder>` | The project folders whose skills are listed too |
| `stack [--json]`, `stack set <category> <preset\|off>`, `stack pick <category> <skill>… --add [<skill>… --drop]`, `stack apply`, `stack adopt <id>` | Choose skills by category, then make the disk match; `--dry-run` shows the steps and changes nothing ([below](#categories-and-presets)) |
| `sources [<id>] [--all] [--json]` | Each source's curated skills; `--all` lists every skill it has at its pin ([below](#everything-upstream-compare-and-try)) |
| `compare <category> [presets…] [--json]` | Presets side by side: skills, cost, needs, licence, check notes and conflicts with your picks (read-only) |
| `try <category> <preset\|skill…> --project <dir>` | Install a preset or a mix into one project only; your global setup is untouched |
| `connectors`, `connect` / `disconnect <name>` | Optional apps that plug into your agents; connecting installs their skills through the same steps |
| `deploy list\|show\|add\|remove` | Your deploy targets and where their secrets live |
| `update` | Pull hashstack, refresh rule files, apply your categories and connectors, and say how many skills are behind their pin |
| `rewire [--all] [--backup]` | Refresh rule files after editing your overlay; `--all` also writes them for Claude Code, Codex and Gemini/Antigravity before they're installed; `--backup` backs up first |
| `backup [list]`, `restore <id>` | Back up your agents' rule and settings files, list backups, put one back |
| `park` / `unpark <id>`, `delete <id>`, `restore <backup>` | Turn a skill off without losing it, bring it back, or delete it with a backup first ([below](#parking-and-deleting-skills)) |
| `plugin list [--json]`, `plugin on\|off <id>` | List Claude's plugins, on and off; turn one on or off through Claude's own `claude plugin` ([below](#skills-inside-claude-plugins)) |
| `profile list\|use\|save\|new\|remove <name>` | Save and switch whole setups: rule files, categories, parked skills, plugin switches ([below](#backups-and-profiles)); `use --dry-run` shows the steps |
| `ui` | Open a local control panel in your browser: first-run setup, what loads into every session, categories, every skill, connectors, deploy targets |
| `agents [--json]`, `agents install <name>` | Coding agents: installed, signed in, rules wired; install one with its official installer |
| `secrets` | Where secrets go (hint: not in an AI chat) |

### The skill list

`hashstack skills` lists every skill your agents can load, from every
agent's skills folder, from Claude plugins, and from the project folders
you've added. A skill linked into several folders is one row, with every
agent that reads it. Each row shows its owner (a category, a Claude plugin,
or yours), its always-on token cost, and its state: active, parked, missing
(a broken link) or drifted (a parked skill that came back). Rows with the
same name are flagged as duplicates; rows with very similar descriptions are
flagged as near-duplicates, as a hint only. Where agents read skills is a
table with a confidence mark per agent: documented, confirmed by probe, or
unconfirmed. The command only reads; it never looks inside the park folder,
and `status` counts the same rows. A plugin skill that can't be parked says
why, in the list and as `parkRefused` in `--json`.

`hashstack skills show <id>` prints a skill's `SKILL.md`, up to its first
256 KB. Project folders are added with `hashstack projects add <folder>`: an
absolute path to an existing folder that isn't your home folder. hashstack
never searches for projects on its own.

### Categories and presets

The skills you want are grouped into categories. In each one you pick a
curated preset with `stack set`, turn it `off`, or tick and untick single
skills with `stack pick`, which makes it Custom (`stack pick design a b --add
c --drop` ticks `a` and `b` and unticks `c` in one go). `hashstack stack`
shows each category's choice and the steps that would make the disk match.
Every category starts off.

- **Your choice is saved first, then applied.** Each command shows the steps
  and asks before it saves or changes anything (`--yes` skips the question;
  without a terminal and without `--yes`, nothing changes). If a step fails,
  the choice stays saved, the report names the steps not done, and
  `stack apply` finishes the job.
- **Turning a skill off parks it**, so switching back is instant and works
  offline. Nothing is deleted by a change of choice; `delete` is the only way
  to remove a skill.
- **hashstack only touches the skills it installed.** A skill that is already
  on disk but wasn't installed by hashstack is shown as "present, not
  managed" and left alone; `stack adopt <id>` hands it to hashstack, and
  hashstack never installs over it.
- `--dry-run` on `stack set`, `stack pick`, `stack apply`, `connect` and
  `disconnect` prints the steps and changes nothing; `--json` prints them as
  data.
- Your choices live in `~/.config/hashstack/config.json`. A config from an
  older hashstack (without `"version": 2`) reads as empty, and `status` says
  so once; choose again and it is rewritten.
- `update` also applies your categories, and `plugin on|off` is remembered.
  If something brings a parked skill back, the next apply parks it again.
  A skill folder that came back different from its parked copy is shown to
  you with that copy instead.

### Everything upstream, Compare and Try

- **Everything upstream.** Each source offers a curated few of its skills.
  `hashstack sources <id> --all` lists every skill the pinned skills CLI
  would install from it at the pinned commit (`add <url> -l`), and Custom
  accepts any of them: `stack pick design open-design:<name> --add`. The
  listing is fetched once per pinned commit and cached in
  `~/.cache/hashstack/upstream/`; nothing else fetches it, so `status` and
  apply stay offline. A name is accepted only if it is in that cached listing.
  If the listing can't be fetched, the curated skills still work.
- **Compare.** `hashstack compare design` puts a category's presets side by
  side: their skills, their always-on token cost (known only for skills
  already on disk; the rest are counted as unknown), what they need, licence
  and credit, when and at which commit they were checked, and what each would
  warn about next to your other picks. Apps that aren't skills are listed
  greyed out.
- **Try in one project.** `hashstack try design stitch --project ~/Git/site`
  installs a preset, or any skills you name, into that project only (the
  skills CLI's `-p`, run in the project folder). Your global choice and
  global skills are untouched. The folder is added to the projects the skill
  list scans, and the install is recorded under that project. A project
  folder must be an existing folder that isn't your home folder, a
  filesystem root, or inside an agent's config folder or hashstack's own.
  hashstack never installs over a skill already in the project. To remove a
  trial, park or delete its rows in the skill list.

### Backups and profiles

Before hashstack first writes a rule file, it backs up your agents' rule and
settings files to `~/.config/hashstack/backups`: `CLAUDE.md`, `AGENTS.md`,
`GEMINI.md`, settings, skills, commands and prompts from `~/.claude`,
`~/.codex` and `~/.gemini`. It never copies sign-in tokens, chat history or
caches. `hashstack backup` makes one any time and `hashstack restore <id>`
puts one back, backing up the current files first. A restore puts back what
was backed up and removes rule files that didn't exist then; skills and
commands added since stay.

If your rule files already hold your own rules, the setup asks how to
combine them with hashstack's. **Merge** puts the core at the top and keeps
yours below. **Profiles** keeps them apart: your files become the profile
`my-setup`, and hashstack's rules get a profile of their own, `hashstack`.

A profile is a saved setup: the three rule files, each category's choice,
connected connectors, skills you parked by hand, and whether each Claude
plugin is on. Switching to one rewrites the rule files in place, saves the
profile's choices as yours, and makes the disk match through the same steps
as `stack apply`; agents pick it up in their next session. Switching saves
the active profile first, so edits made since are kept. Skills you leave are
parked, so switching back is instant and works offline; only a skill that
was never installed is downloaded, at its pinned commit. `profile use
<name> --dry-run` prints the steps first.

- If a step fails, your choices already point at the new profile and the
  output names what's left; `profile use <name>` again finishes it. Using
  the active profile again puts its saved choices back (that's how it
  finishes), so run `profile save <name>` first to keep changes made since.
- Plugins switch only if the profile names them and they're still
  installed. A plugin installed after the profile was saved is left as it is
  and listed as "not in this profile".
- A preset that no longer exists becomes Custom with the skills it picked
  when the profile was saved, with a warning.
- A profile made with `--empty` holds no choices: switching to it swaps the
  rule files and leaves your skills as they are.

One example ships: **minimal**, core rules only and every category off.
`profile use minimal` creates it the first time. Add as many as you like:
`profile new <name>` copies your current setup (`--empty` starts blank),
`profile save <name>` stores the current setup under a name, and `profile
remove <name>` deletes one that isn't active. The control panel lists them,
with minimal, and shows what a switch will park, unpark, download and
switch before it runs.

### Parking and deleting skills

**Parking** turns a skill off without deleting it. hashstack moves the
skill's folder to `~/.config/hashstack/parked/`, where no agent looks, so
switching back is instant and works offline. Agents notice from their next
session.

- Other agents' links to the skill are noted, removed, and put back when you
  unpark.
- A skill the skills CLI installed is also taken out of that CLI's lockfile,
  so `npx skills update` doesn't reinstall it. Unparking puts the entry back
  exactly as it was. If the lockfile is in a format hashstack hasn't seen,
  it refuses before it moves anything.
- hashstack never runs `skills remove`. That command also deletes folders
  with the same name that belong to other agents.
- A link into a folder you keep elsewhere, such as a git checkout, is parked
  as the link. What it points to is never touched.
- hashstack never parks over something. If the original place is taken
  again when you unpark, it stops and shows you both copies.
- Parking a skill a category picks unticks it there, so that category
  becomes Custom; the plan is shown before anything changes. Unparking a
  skill hashstack installed ticks it again, when exactly one category offers
  it. Otherwise no category picks it, and the next apply parks it again.

**Deleting** is a separate, explicit step. It parks the skill and then moves
it to `~/.config/hashstack/backups/skills/`. `hashstack restore <backup>`
puts it back where it was, links and lockfile entry included. A skill that a
category picks or a connector brings can't be deleted while it does, because
the next apply would install it again: park it or disconnect first.

Each of these asks before it changes anything (`--yes` skips the question).
They run one at a time: if one is already running, the next reports that
hashstack is busy. A lock left behind by a process that died is reported
for you to clear, never taken over.

### Updating skills

Versions move only when the curated manifest moves. Nothing updates on its
own: `hashstack skills --behind` and the panel's "Update available" filter
list the skills hashstack installed whose pin has moved, and `hashstack
skill update <id>` updates one of them.

- **A skill hashstack installed** is installed again at the manifest's pin,
  never past it. A parked one updates its parked copy and stays parked.
- **Your own skill** is updated with `skills update`, unpinned: it moves to
  whatever its skills lockfile entry names. hashstack shows "upstream
  unknown" for one the lockfile doesn't name a source for.
- **A skill inside a Claude plugin** updates with its plugin, through `claude
  plugin update`. Skills of that plugin you parked stay parked.

An update replaces the skill's folder, so edits you made to it are lost.

### Skills inside Claude plugins

Claude Code owns plugin folders. hashstack reads them, but it never edits
Claude's settings, its list of installed plugins or its marketplaces.

- **`plugin off` is the switch Claude supports.** `hashstack plugin off <id>`
  runs `claude plugin disable <id>` and then checks that the plugin really is
  off; `plugin on` does the reverse. `plugin list` shows every installed
  plugin, including the ones that are off (their skills aren't listed,
  because no agent loads them).
- **You can park a single skill inside a plugin.** Only that skill's folder
  moves; the plugin's other skills, commands, hooks and manifest stay.
  hashstack needs `claude` on your PATH for this, to see where Claude reads
  the plugin from.
- **Official plugins auto-update.** An update installs a fresh copy of the
  plugin, so a parked plugin skill comes back until hashstack next runs
  `apply`. `hashstack skills` shows it as drifted in the meantime, and
  parking it again keeps the new version's copy in place of the old one.
  hashstack has no background process: drift is noticed when hashstack runs.
- Some plugins are read straight from their marketplace folder, a git
  checkout that Claude updates. Moving a skill there wouldn't hide it, so
  hashstack refuses: "park not supported for this plugin; turn the plugin
  off instead".
- Unparking puts the skill into the plugin's current version. If the plugin
  has been updated since and that version no longer has the skill, hashstack
  reports it "moved or removed upstream" and keeps the parked copy. If the
  current version already has the skill again, the parked copy is dropped.

### The control panel

`hashstack ui` serves a page on `127.0.0.1` with a token made fresh for
each launch, and opens it. It runs the same CLI commands you would type, one at a time, and shows
their output. The only thing it loads from the internet is agent logos:
images from [provider-icons](https://github.com/agenticdriver/provider-icons)
on jsDelivr, at the latest 1.x release so new marks appear without a
hashstack update. They load as images, which can't run code; without a
connection the page shows lettered tiles instead. A sidebar holds the
token count, grouped by category, with your profiles pinned to its
foot; agents, the stack, every skill, connectors and deploy targets each get a tab. The
Stack tab has one card per category: a select with its presets (the
recommended one is marked), Custom when your ticks match no preset, and
Off; under it, the category's skills grouped by source, with credit,
licence, what each needs and whether it's installed or parked. Skills that
install into the same folder act as a pair: ticking one unticks the other.
Changes are drafts until you press **Apply**, which shows the steps it will
take (install, park, unpark) and asks first. **Show everything upstream**
under a source lists every skill it has at its pin (fetched once, then
cached), to tick like the curated ones. **Compare** opens the category's
presets side by side, each with **Use this** and **Try in a project…**; the
latter takes a typed folder path (or one of your recent project folders) and
shows the steps before installing. Connectors turn on and off
with a switch that moves once the command has finished.

The **Skills** tab is the `hashstack skills` list as a table: name, owner,
the agents that read it, its token cost and its state. You can search names
and descriptions, filter by agent, owner, state and duplicates, and narrow
it to your home folder or one project folder (add one there by typing its
path; the CLI checks it). Opening a row shows its `SKILL.md` as plain text,
never rendered, beside where it lives, who owns it, its source, licence and
duplicates. From there you can park or unpark it, delete it (the confirm
names where the backup goes) or turn its Claude plugin off. Deleted skills
are listed with **Restore**, and Claude's plugins, including the ones that
are off, each have a switch. When a parked skill has come back, a banner
says so, with **Park again** and **Keep it**. Every one of these runs the
CLI command for it, with the same confirm and the same one-at-a-time lock.

The sidebar's token count
covers the core, your overlay and installed skill descriptions; plugin
skills and MCP servers aren't counted. The Deploy targets tab adds, edits
and removes deploy targets. The form takes secret *references* only
(an environment variable, GitHub secret, keychain entry or key file path, in
separate fields), checks them in the page with the same rules as the CLI, and
the server checks again before anything is saved. A value in a recognisable
token format (GitHub, OpenAI-style, AWS, Slack, private keys) is refused
without being stored or echoed; a plain password typed where a name belongs
can't be told apart from a name, so the form says plainly not to. Manual
sources are shown as steps to follow, because the page can't do them for
you, and greyed "listed" rows name apps that aren't skills.

The page is built with React, Tailwind and shadcn/ui from [`web/`](web/),
its own package, and the built `index.html`, `app.js` and `app.css` are
committed to `src/ui/`, so the CLI still runs with zero dependencies and a
clone needs no `npm install`. After changing `web/`, run `npm run build`
there; CI rebuilds and fails if `src/ui/` is out of date. The server's
content security policy refuses inline styles, so components that inject
`<style>` tags can't be used as they are: Radix's scroll lock is swapped
for one that sets styles directly, and selects are native.

**First run.** On a machine hashstack hasn't set up yet (no rules wired, no
category on), the panel opens as a short setup: connect your coding agents,
wire the core rules, turn categories on with their recommended presets,
then a checklist of what's ready. You can
reopen it from **Setup** at any time. Rules and categories don't need an agent
yet: the setup can write all three rule files ahead of time, and each agent
reads its file once you install it. The agent step shows Claude Code,
Codex and Antigravity (`agy`) with whether each is installed and signed in
(checked by the exit code of its own status command; nothing it prints is
read). Their **Install** button runs the vendor's official one-line
installer (`curl … | sh`, or `irm … | iex` on Windows) after you confirm
the exact command. It is the one thing the panel runs from the internet
unpinned, it installs into your home folder, and it may add that folder to
your shell profile or user `PATH`. Signing in stays in your terminal. More
agents (Gemini CLI, Grok, Copilot, OpenCode and others) are listed with a
link to their own install guide; hashstack wires rules only for Claude
Code, Codex and the Gemini/Antigravity rules file so far. You can also go on
without connecting any agent.

### Desktop apps

Two optional desktop apps live in [`desktop/`](desktop/), each its own
package so the CLI keeps zero dependencies.

- **Tauri** ([`desktop/tauri`](desktop/tauri)): a window around
  `hashstack ui`, using the same page and server on the system web view, so
  a release build is about 13 MB rather than a bundled browser. The page
  gets no access to Tauri or Node, can show only the local panel, and the
  server exits with the window even if the app is killed.
- **Native, Rust + gpui** ([`desktop/gpui`](desktop/gpui)): a native window
  that reads `hashstack status --json` and runs the same CLI commands. It
  covers the session stack, each category (title, current choice, and a
  switch between its recommended preset and Off) and connectors. Presets
  beyond the recommended one, single skills and deploy targets stay in the
  web panel.

**Installers.** The release workflow builds both apps from a version tag:
the Tauri app as `hashstack-app` (Linux `.deb`, `.rpm`, AppImage; Windows
`.msi` and setup `.exe`; macOS `.dmg`) and the gpui app as
`hashstack-native` (Linux `.deb` and AppImage; Windows `.msi` and setup
`.exe`; Apple Silicon `.dmg`). The workflow hasn't run yet, so there is no
release to download. Both apps' Linux packages have been installed on
clean Ubuntu 24.04 (and the Tauri `.rpm` on Fedora 44). On Windows 11, both
apps' setup `.exe`s have been built, installed and opened, and a real skill
install was run from the Tauri window; the `.msi` builds were not installed. The
macOS builds have never run, and the gpui AppImage built on Ubuntu 22.04
fails to package. The installers are
**unsigned** (macOS builds get an ad-hoc signature so Apple Silicon doesn't
call them damaged): macOS asks you to approve the app under System Settings
→ Privacy & Security, and Windows SmartScreen asks you to choose "Run
anyway". Each app carries its own copy of the CLI; the `hashstack` command
itself still comes from npm or a checkout. Your rule files have one owner:
if they already import a hashstack checkout's core, an installed copy (an
app or npm) leaves the wiring to that checkout and says so, and a checkout
replaces an installed copy's import rather than adding a second one.

Both apps need Node.js 22.20 or newer, because the CLI and the skill
installs run on it. They use the first new-enough `node` on your `PATH`,
then on your login shell's `PATH` (so nvm, fnm and Homebrew installs are
found from a desktop launcher, even past an older distro Node), and
`HASHSTACK_NODE` overrides both. If none is found, or it's too old, the app
says so.

To build installers yourself: `cargo tauri build` in `desktop/tauri` (needs
`cargo install tauri-cli`), or `cargo packager --release` in `desktop/gpui`
(needs `cargo install cargo-packager`). Both build the CLI first. For a
quick `cargo run` of the Tauri app, run `npm run build` at the root once
first: the app bundles that build. On Fedora, install
`webkit2gtk4.1-devel` (Tauri) and `libxkbcommon-x11-devel` (gpui); other
systems are listed in [Tauri's prerequisites](https://tauri.app/start/prerequisites/).
Packages built on a new distro need its new glibc; the release builds on
Ubuntu 22.04 so they run on older systems too.

## Deploy targets

`hashstack deploy add` records where things deploy — host, user, port, URL,
notes — so agents stop asking and stop guessing:

```sh
hashstack deploy add web --kind vps --host deploy.example.com --user app \
  --url https://app.example.com \
  --secret SSH_KEY=file:~/.ssh/id_ed25519 --secret API=env:APP_API_TOKEN
```

`--secret` accepts only **references** — `env:`, `gh:` (GitHub Actions
secret), `keychain:`, or `file:` (a key path) — and rejects anything else,
so a value pasted there can't end up on disk. URLs with an embedded password
and obvious tokens in other fields are refused too, but free-text notes are
yours to keep clean. Profiles live in
`~/.config/hashstack/deploy/` (mode 600). Agents read the generated
`DEPLOY.md` there only when deploying; one pointer line in your overlay tells
them where it is, so it costs nothing in other sessions.

## Connectors

Connectors are optional apps by the same author that plug into your agents.
They're never connected by `init`, only listed. They're kept apart from the
categories ([stack/connectors.json](stack/connectors.json)), but use the same
source format and the same pinned install and park steps:

| Connector | What it adds |
|---|---|
| [Android Agent Lab](https://github.com/hashimkarim/android-agent-lab) | Share Android devices and emulators between agent threads |
| [themespace](https://themespace.app) | Your palette and design system as a DESIGN.md + tokens package agents follow |
| [AgenticDriver](https://github.com/agenticdriver/agenticdriver) | For app builders: run work on your users' own agent CLIs or model APIs |

## Categories & credits

All third-party content is installed from its upstream at a pinned commit,
never copied into this repo: see [stack/manifest.json](stack/manifest.json).
Each category's recommended preset is listed first.

| Category | Presets | Source | Licence |
|---|---|---|---|
| design | frontend-design + unslop (recommended), Open Design (standalone subset), Astryx, UI UX Pro Max, Stitch | [anthropics/skills](https://github.com/anthropics/skills) | Apache-2.0, per skill (`frontend-design`) |
| | | [heydamir/unslop](https://github.com/heydamir/unslop) | CC BY 4.0 |
| | | [nexu-io/open-design](https://github.com/nexu-io/open-design) | Apache-2.0 |
| | | [meta/astryx](https://github.com/meta/astryx) | MIT |
| | | [nextlevelbuilder/ui-ux-pro-max-skill](https://github.com/nextlevelbuilder/ui-ux-pro-max-skill) | MIT |
| | | [google-labs-code/stitch-skills](https://github.com/google-labs-code/stitch-skills) | Apache-2.0 |
| coding | dzhng/skills workflow (recommended) | [dzhng/skills](https://github.com/dzhng/skills) | MIT |
| hardware | kicad-happy (recommended), Wokwi simulation, kicad-happy + Wokwi + board debugger | [aklofas/kicad-happy](https://github.com/aklofas/kicad-happy), [wokwi/skills](https://github.com/wokwi/skills), [embedded-debugger-mcp](https://github.com/Adancurusul/embedded-debugger-mcp) (by hand) | MIT |
| academic | thesis-skills (recommended) | [thesis-skills](https://github.com/hashimkarim/thesis-skills) | MIT |
| scraping | Scrapling (recommended) | [Scrapling](https://github.com/D4Vinci/Scrapling) | BSD-3-Clause |
| release | coming soon | | |

A licence or credit set on a single offer overrides its source's; the panel
and `status --json` show each skill's own.

The always-on core rules live in their own repo,
[hstack-core](https://github.com/hashimkarim/hstack-core), which carries
the full credits (pstack, gstack, mattpocock/skills, Karpathy's
guidelines) and tracks those upstreams so new ideas get re-distilled,
never pasted. hashstack ships a pinned snapshot of it:
[core/CORE_LOCK.json](core/CORE_LOCK.json) records the exact commit, and
`node scripts/sync-core.ts` pulls a newer one when hstack-core moves.
The credits are also embedded in [core/AGENTS.md](core/AGENTS.md) itself,
so they travel with the file wherever it's copied or installed.

## License

MIT. This repo holds *pointers* only: each installed suite keeps its own licence.
