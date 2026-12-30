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
Codex, Gemini) — one short rulebook that loads everywhere, plus skills
chosen by category for what you actually do. Keep it as-is, or customize it
in an overlay that updates never touch.

## Why

Installing every popular skill collection buries your agent in noise: every
skill's description loads into every session. hashstack takes the opposite
bet:

1. **Tiny always-on core.** [core/AGENTS.md](core/AGENTS.md), one short file:
   proof-of-done discipline, surgical changes, when to ask vs proceed.
   That's the only thing every session pays for. The core is owned by
   [hstack-core](https://github.com/hashimkarim/hstack-core) and pinned
   here as a snapshot.
2. **Skills by category, off until you choose.** The categories are
   listed under [Categories & credits](#categories--credits). In each one
   pick a curated preset, tick single skills, or leave it off; a skill you
   turn off is disabled, not deleted. `hashstack status` shows what's
   loaded into every session.
3. **Install, never fork.** Third-party suites are installed from their
   upstream repos, with credit — pinned to a reviewed commit and limited to
   the curated skills, not the whole repo. Updates arrive when the curated
   manifest moves its pins; a weekly CI check reports how far each pin has
   fallen behind and flags curated skills renamed upstream. Nothing is vendored.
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

`init` detects your agents, sets up hashstack's rules (with your confirmation),
asks what you work on, and sets each matching category to its recommended
preset. Nothing installs without a yes.

### Installing for someone (instructions for AI agents)

If a user asks you to set hashstack up for them, your shell has no terminal
for `init`'s questions: every prompt is printed and answered "no", and
nothing changes. So you ask the questions in the chat and run each step
with `--yes` once they agree. Offer them two ways:

**In the chat (CLI).**

1. Clone the repo as above, then run `node src/cli.ts status --json`. It is
   read-only. `agents` shows which agents were found and whether their rules
   are set up. `stack.categories` lists each category with its
   `question`, `description`, its `presets` (one is `recommended`) and the
   skills each source offers.
2. Ask the user each category's `question` in your own words, and say which
   preset you'd pick. Tell them which rule files will get one line importing
   the core (one per detected agent, e.g. `~/.claude/CLAUDE.md`). Skip
   categories marked `comingSoon`.
3. With their go-ahead, run `node src/cli.ts rules refresh --yes` to set up the rules,
   then `node src/cli.ts stack set <category> <preset> --yes` for each
   category they chose. Run each `stack set` with `--dry-run` first to see
   its steps without changing anything (`rules refresh` takes it too).
4. `stack set` installs the preset's skills itself, through the pinned
   `npx skills add -g`. A preset that names a `manual` source only prints its
   steps. Show those steps to the user, and run them yourself only if they
   ask you to.
5. Finish with `node src/cli.ts status` and show them what's loaded into every session.

**In a window (GUI).** Run `node src/cli.ts ui` as a background process. It
opens the control panel in their browser and prints its address, a
`http://127.0.0.1:<port>/#t=<token>` URL. Give them that URL in case no
browser opened; on a remote machine use `--no-open` and forward the port.
They pick categories and connected apps themselves. Stop the process when
they're done. The token is only valid for that run, so don't save it.

Either way: don't run `init --yes`, which says yes to every category. Don't
write to rule files by hand, and put no secrets in the chat (see
`hashstack secrets`).

## Commands

Run `hashstack` with no command for every flag.

| Command | Does |
|---|---|
| `init` | Detect agents, set up hashstack's rules, ask what you work on, set matching categories to their recommended presets |
| `status` | Agents, each category's choice, what's loaded into every session (read-only) |
| `health` | What needs you, each with the one command that fixes it, then what your choices need (programs on PATH) and the checks: agents, rules, skills lockfile, Claude plugin conflicts and costs (read-only) |
| `skills` | Every skill any agent can see: who reads it, who owns it, what it costs, whether it's installed twice ([below](#the-skill-list)) |
| `skill update` | Update one skill, or with `--all` every one hashstack installed ([below](#updating-skills)) |
| `projects` | The project folders whose skills are listed too; `add` or `remove` one |
| `stack` | Choose skills by category, then make the disk match ([below](#categories-and-presets)) |
| `sources` | Each source's curated skills, or everything it has at its pin ([below](#everything-upstream-compare-and-try)) |
| `compare` | A category's presets side by side, with when each was last reviewed (read-only) |
| `try` | Install a preset or a mix into one project only; your global setup is untouched |
| `connector` | List connected apps, or turn one on or off ([below](#connected-apps)) |
| `deploy` | Your deploy targets, where their secrets live, and which app goes where ([below](#deploy-targets)) |
| `runners` | GitHub Actions runners on your own Windows machines ([below](#github-actions-runners)) |
| `update` | Pull hashstack, refresh rule files, apply your categories and connected apps, count skills with an update available; a pull that fails stops it there, with exit code 1; `--check` only asks whether a newer hashstack is out |
| `rules refresh`, `rules setup`, `rules show` | Refresh rule files after editing your personal rules; `setup` also writes them for agents not installed yet; `show core\|personal` prints hashstack's rules or yours |
| `backup`, `restore` | Back up your agents' rule and settings files; `restore` puts back a backup or a removed skill |
| `disable`, `enable`, `remove` | Turn a skill off without losing it, bring it back, or remove it with a backup first ([below](#disabling-and-removing-skills)) |
| `plugin` | List Claude's plugins and enable or disable one ([below](#skills-inside-claude-plugins)) |
| `profile` | Save, show and switch whole setups ([below](#backups-and-profiles)) |
| `folder` | Put a profile's skills and rules in a folder of your own ([below](#custom-folders)) |
| `ui` | A local control panel in your browser ([below](#the-control-panel)) |
| `agents` | Coding agents: installed, signed in, rules set up; install one with its official installer |
| `hook install`, `hook uninstall` | Tell running agent sessions when your skills change ([below](#running-sessions-hear-about-changes)) |
| `secrets` | Where secrets go (hint: not in an AI chat) |

### The skill list

`hashstack skills` lists every skill your agents can load, from every
agent's skills folder, from Claude plugins, and from the project folders
you've added. A skill linked into several folders is one row, with every
agent that reads it. Each row shows its owner (a category, a connector, a
Claude plugin, installed by hashstack but no longer picked, or yours), its
always-on token cost, and its state: enabled, disabled, broken link, or
re-enabled by a plugin update (a disabled skill that came back). Rows with
the same name are flagged as installed twice; rows with very similar
descriptions are flagged as similar, as a hint only. Where agents read skills is a
table with a confidence mark per agent: documented, confirmed by probe, or
unconfirmed. The command only reads. Disabled rows come from hashstack's
own record; their description comes from the kept copy, and they cost
nothing. `status` adds up the always-on cost of enabled and re-enabled rows,
leaving out skills inside Claude plugins. A skill that can't be disabled (one
inside some plugins, or one a connected app also brings) says why, in the
list and as `disableRefused` in `--json`.
`--search <text>` keeps rows whose name or description holds the text (any
case), `--sort tokens|name` orders them, and `--scope global|<folder>` keeps
the global skills or one project folder's; the panel's filters run these
same flags.

`hashstack skills show <id|ref>` describes any skill: one on disk or
disabled (by id), or one a source offers at its tested version, installed
or not (by ref, like `anthropic-skills:frontend-design`). It prints the
skill's own description, its token cost (exact from its frontmatter, or
"about" from the source's listing), its tested version, and its
`SKILL.md` as plain text, up to its first 256 KB. A disabled skill is read
from hashstack's store. An uninstalled skill's `SKILL.md` is fetched once
from raw.githubusercontent.com at the pinned commit and cached; that
fetch, and the GitHub file list it needs for a skill outside the curated
offers, are the only network requests hashstack makes itself. Project folders are added with `hashstack projects add <folder>`: an
absolute path to an existing folder that isn't your home folder. hashstack
never searches for projects on its own. `projects remove <folder>` stops
listing one and leaves the folder alone; it refuses while a skill in it is
disabled by hand, since that skill couldn't be enabled again.

### Categories and presets

The skills you want are grouped into categories. In each one you pick a
curated preset with `stack set`, turn it `off`, or tick and untick single
skills with `stack enable` and `stack disable`, which makes it your own mix.
`stack apply --changes <file|->` takes several changes at once (choices,
skill switches, Enable all for a source, connected apps, plugins, hand
disables) as `{"version": 1, "intents": [...]}` and saves and applies them
as one batch; a single command is the same batch of one. `hashstack stack`
shows each category's choice and the steps that would make the disk match.
Every category starts off.

- **Your choice is saved first, then applied.** Each command shows the steps
  and asks before it saves or changes anything (`--yes` skips the question;
  without a terminal and without `--yes`, nothing changes). If a step fails,
  the choice stays saved, the report names the steps not done, and
  `stack apply` finishes the job.
- **Turning a skill off disables it**, so switching back is instant and works
  offline. Nothing is deleted by a change of choice; `remove` is the only way
  to remove a skill.
- **Two skills that install into the same folder can't both be on.** The
  plan warns, the panel says so on both skills, and enabling one in a category
  switches the other off there.
- **A command-line tool a skill needs is installed too**, as one more
  step, when hashstack knows its package (the Astryx CLI through npm, the
  Scrapling CLI through uv) and that package manager is on your PATH. It
  installs as you, never with sudo, and never uninstalls. Anything else a
  skill needs (Python, an account, a token) stays a "set this up yourself"
  item in `health`, with a link.
- **hashstack only touches the skills it installed.** A skill that is already
  on disk but wasn't installed by hashstack is shown as "installed
  outside hashstack" and left alone; `stack manage <id>` hands it to hashstack, and
  hashstack never installs over it.
- `--dry-run` on `stack set`, `stack enable`, `stack disable`, `stack apply`,
  `disable|enable <id>`, `plugin enable|disable`, `try`, `connector on|off`
  and `profile use` prints the steps and changes nothing;
  `--json` prints them as data.
- Your choices live in `~/.config/hashstack/config.json`. A file without
  `"version": 3` counts as empty, and `status` notes it until you choose
  again.
- `update` also applies your categories, and `plugin enable|disable` is remembered.
  If something brings a disabled skill back, the next apply disables it
  again. A skill folder that came back different from its disabled copy is
  shown to you with that copy instead.

### Everything upstream, Compare and Try

- **Everything upstream.** Each source offers a curated few of its skills.
  `hashstack sources <id> --all` lists every skill the pinned skills CLI
  would install from it at the pinned commit (`add <url> -l`), and your own mix
  accepts any of them: `stack enable design open-design:<name>`. The
  listing is fetched once per pinned commit and cached in
  `~/.cache/hashstack/upstream/`; only this command and opening the category
  or Connected apps in the panel fetch it, so `status` and apply stay offline. A name is accepted only if it is in that cached listing.
  If the listing can't be fetched, the curated skills still work.
- **Compare.** `hashstack compare design` puts a category's presets side by
  side: their skills, their always-on token cost ("about" for a skill known
  only from its source's listing, unknown without one), what they need, licence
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
  trial, disable or remove its rows in the skill list.

### Backups and profiles

Before hashstack first writes a rule file, it backs up your agents' rule and
settings files to `~/.config/hashstack/backups`: `CLAUDE.md`, `AGENTS.md`,
`GEMINI.md`, settings, skills, commands and prompts from `~/.claude`,
`~/.codex` and `~/.gemini`. It never copies sign-in tokens, chat history or
caches. `hashstack backup` makes one any time, `backup list` lists them, and
`hashstack restore <id>` puts one back, backing up the current files first. A restore puts back what
was backed up and removes rule files that didn't exist then; skills and
commands added since stay. It never writes `~/.claude/settings.json`: the
backup keeps a copy you can put back by hand. The only command that writes
that file is `hook install` (and `hook uninstall`), which adds or removes
hashstack's own hook entries and nothing else.

If your rule files already hold your own rules, **Set up rules** puts
hashstack's at the top and keeps yours below. **Make profiles**, offered
beside it, keeps them apart: your files become the profile
`my-setup`, and hashstack's rules get a profile of their own, `hashstack`.
`hashstack profile split` makes the same split from the CLI.

A profile is a saved setup: the three rule files, each category's choice,
connected apps, skills you disabled by hand, and whether each Claude
plugin is on. Switching to one rewrites the rule files in place, saves the
profile's choices as yours, and makes the disk match through the same steps
as `stack apply`; agents pick it up in their next session. Switching saves
the active profile first, so edits made since are kept. Skills you leave are
disabled, so switching back is instant and works offline; only a skill that
was never installed is downloaded, at its pinned commit. `profile show
<name>` lists what a profile holds, and `profile use <name> --dry-run`
prints the steps first.

- If a step fails, your choices already point at the new profile and the
  output names what's left; `profile use <name>` again finishes it. Using
  the active profile again puts its saved choices back (that's how it
  finishes), so run `profile save <name>` first to keep changes made since.
- Plugins switch only if the profile names them and they're still
  installed. A plugin installed after the profile was saved is left as it is
  and listed as "not in this profile".
- A preset that no longer exists becomes your own mix with the skills it picked
  when the profile was saved, with a warning.
- A profile made with `--empty` holds no choices: switching to it swaps the
  rule files and leaves your skills as they are.

One example ships: **minimal**, hashstack's rules only and every category off.
`profile use minimal` creates it the first time. Add as many as you like:
`profile new <name>` copies your current setup (`--empty` starts blank),
`profile save <name>` stores the current setup under a name, and `profile
remove <name>` deletes one that isn't active. The control panel lists them,
with minimal, and shows what a switch will disable, enable, download
and switch before it runs.

### Disabling and removing skills

**Disabling** turns a skill off without deleting it. hashstack moves the
skill's folder to `~/.config/hashstack/disabled/`, where no agent looks, so
switching back is instant and works offline. Agents notice from their next
session. `hashstack skills --state disabled` lists disabled skills;
`enable` or `restore` with no id prints the ids they take.

- Other agents' links to the skill are noted, removed, and put back when you
  enable it.
- A skill the skills CLI installed is also taken out of that CLI's lockfile,
  so `npx skills update` doesn't reinstall it. Enabling puts the entry back
  exactly as it was. If the lockfile is in a format hashstack hasn't seen,
  it refuses before it moves anything.
- hashstack never runs `skills remove`. That command also deletes folders
  with the same name that belong to other agents.
- A link into a folder you keep elsewhere, such as a git checkout, is disabled
  as the link. What it points to is never touched.
- hashstack never disables over something. If the original place is taken
  again when you enable, it stops and shows you both copies.
- Disabling a skill a category picks takes it out there, so that category
  becomes your own mix; the plan is shown before anything changes. Enabling a
  skill hashstack installed ticks it again, when exactly one category offers
  it. Otherwise no category picks it, and the next apply disables it again.

**Removing** is a separate, explicit step. It disables the skill and then moves
it to `~/.config/hashstack/backups/skills/`. `hashstack restore <id>` puts
it back where it was, links and lockfile entry included; it is the same
`restore` as for rule-file backups, and the id's shape says which. A skill
that a category picks or a connector brings can't be removed while it
does, because the next apply would install it again: disable it or
turn the connected app off first.

Each of these asks before it changes anything (`--yes` skips the question).
They run one at a time: if one is already running, the next reports that
hashstack is busy. A lock left behind by a process that died is reported
for you to clear, never taken over.

### Updating skills

Versions move only when the curated manifest moves. Nothing updates on its
own: `hashstack skills --updates` and the panel's Updates page
list the skills hashstack installed whose tested version has moved, `hashstack
skill update <id>` updates one of them, and `skill update --all` updates
every one of them after one question.

- **A skill hashstack installed** is installed again at the manifest's pin,
  never past it. A disabled one updates its disabled copy and stays disabled.
- **Your own skill** is updated with `skills update`, unpinned: it moves to
  whatever its skills lockfile entry names. hashstack shows "upstream
  unknown" for one the lockfile doesn't name a source for.
- **A skill inside a Claude plugin** updates with its plugin, through `claude
  plugin update`. Skills of that plugin you disabled stay disabled.

An update replaces the skill's folder, so edits you made to it are lost.

### Running sessions hear about changes

`hashstack hook install` lets Claude Code, Codex, Gemini and Antigravity
sessions that are already running find out when you change your skills,
rules or profile, on their next model turn. Each agent gets one short note
naming the skills now on (with their paths) and now off. Until something
changes, the hook adds nothing. It covers only the agents it finds. It backs
up each settings file first to `~/.config/hashstack/hook-backups`, then
appends hashstack's own entries, leaving every other key and hook as it was.
`--dry-run` previews it, a second run changes nothing, and `hook uninstall`
removes exactly those entries. Codex asks you to trust new hooks: open
`/hooks` in Codex once after installing. How it works:
[specs/live-sync.md](specs/live-sync.md).

### Skills inside Claude plugins

Claude Code owns plugin folders. hashstack reads them, but it never edits
Claude's settings, its list of installed plugins or its marketplaces.

- **`plugin disable` is the switch Claude supports.** `hashstack plugin
  disable <id>` runs `claude plugin disable <id>` and then checks that the
  plugin really is off; `plugin enable` does the reverse. `plugin list` shows every installed
  plugin, including the ones that are off (their skills aren't listed,
  because no agent loads them).
- **You can disable a single skill inside a plugin.** Only that skill's folder
  moves; the plugin's other skills, commands, hooks and manifest stay.
  hashstack needs `claude` on your PATH for this, to see where Claude reads
  the plugin from.
- **Official plugins auto-update.** An update installs a fresh copy of the
  plugin, so a disabled plugin skill comes back until hashstack next runs
  `apply`. `hashstack skills` shows it as re-enabled by a plugin update in
  the meantime, and disabling it again keeps the new version's copy in place of the old one.
  hashstack has no background process: drift is noticed when hashstack runs.
- Some plugins are read straight from their marketplace folder, a git
  checkout that Claude updates. Moving a skill there wouldn't hide it, so
  hashstack refuses: "disabling is not supported for this plugin; disable
  the plugin instead".
- Enabling puts the skill into the plugin's current version. If the plugin
  has been updated since and that version no longer has the skill, hashstack
  reports it "moved or removed upstream" and keeps the disabled copy. If the
  current version already has the skill again, the disabled copy is dropped.

### The control panel

`hashstack ui` serves a page on `127.0.0.1` with a token made fresh for each
launch, and opens it. The panel is a front end to the CLI, not a second
implementation: every action runs the CLI command you would type, one at a
time under the same lock and with the same confirm, and shows its output.

- **Edits are drafts until Apply.** Picking presets or ticking skills
  changes nothing on disk. **Apply** first shows the steps it will take,
  from the command's own `--dry-run --json`, and asks. Switching profiles
  and trying a preset in a project show their steps the same way.
- **The page itself loads only agent logos from the internet**, from
  [provider-icons](https://github.com/agenticdriver/provider-icons) on
  jsDelivr at the latest 1.x release, so new marks appear without a
  hashstack update. They load as images, which can't run code; without a
  connection the page shows lettered tiles instead.
  The CLI behind it reads GitHub when you open a category or a skill you
  don't have (its source's list of skills, its `SKILL.md`, at the tested
  version), and looks for a newer hashstack only when you press Check for
  updates.
- **Secrets by reference only.** The deploy form takes secret references
  (an environment variable, GitHub secret, keychain entry or key file path)
  and checks them in the page with the CLI's rules; the server checks again
  before anything is saved. A value in a recognisable token format is
  refused without being stored or echoed. A plain password typed where a
  name belongs can't be told apart from a name, so the form says plainly
  not to.
- **A skill's `SKILL.md` is shown as plain text**, never rendered.
- **Home's token count** covers the core, your overlay, installed skill
  descriptions and Claude plugins' skills; MCP servers aren't counted.

**First run.** On a machine hashstack hasn't set up yet (no rules set up, no
category on, nothing connected), the panel opens on **Setup**: your agents,
their rules, what you work on, connected apps, then one Apply. Installing an
agent and setting up rules show their steps and ask at once; the rest is
applied together at the end, so closing the window before that leaves your
choices unmade. Finishing or skipping it runs `hashstack init --done`, and
**Setup** in the menu opens it again. Rules don't need an agent yet: the setup can write all three rule files
ahead of time, and each agent reads its file once you install it. Whether an
agent is installed and signed in is judged by the exit code of its own
status command; nothing it prints is read. An agent's **Install** button
runs the vendor's official one-line installer after you confirm the exact
command. It is the one thing the panel runs from the internet unpinned: it
installs into your home folder and may add that folder to your shell
profile or user `PATH`. Signing in stays in your terminal. hashstack sets up
rules only for Claude Code, Codex, and the rules file Gemini and Antigravity share;
other agents are listed with a link to their own install guide.

The page is built with React, Tailwind and shadcn/ui from [`web/`](web/),
its own package, and the built `index.html`, `app.js` and `app.css` are
committed to `src/ui/`, so the CLI still runs with zero dependencies and a
clone needs no `npm install`. After changing `web/`, run `npm run build`
there; CI rebuilds and fails if `src/ui/` is out of date. The server's
content security policy refuses inline styles, so components that inject
`<style>` tags can't be used as they are: Radix's scroll lock is swapped
for one that sets styles directly, and selects are native.

### Desktop apps

Two optional desktop apps live in [`desktop/`](desktop/), each its own
package so the CLI keeps zero dependencies.

- **Tauri** ([`desktop/tauri`](desktop/tauri)): a window around
  `hashstack ui`, using the same page and server on the system web view, so
  a release build is about 13 MB rather than a bundled browser. The page
  gets no access to Tauri or Node, can show only the local panel, and the
  server exits with the window even if the app is killed.
- **Native, Rust + gpui** ([`desktop/gpui`](desktop/gpui)): a native window
  over the same commands, with no server or browser. It carries the
  command line as one Rust program ([`rust/`](rust)), so it runs without Node. Home shows what
  every session loads and what needs you, each with its fix, and each
  category has its page of choices and skills. Your changes wait in one list
  until you apply them, and every change shows its steps first. The other
  pages are still being built; until then use `hashstack ui` for connected
  apps, plugins, profiles, deploy targets and single skills outside a
  category.

**Installers.** The release workflow builds both apps from a version tag:
the Tauri app as `hashstack-app` (Linux `.deb`, `.rpm`, AppImage; Windows
`.msi` and setup `.exe`; macOS `.dmg`) and the gpui app as
`hashstack-native` (Linux `.deb` and AppImage; Windows `.msi` and setup
`.exe`; Apple Silicon `.dmg`). No release has been published yet, so build
the installers yourself (see below). The installers are
**unsigned** (macOS builds get an ad-hoc signature so Apple Silicon doesn't
call them damaged): macOS asks you to approve the app under System Settings
→ Privacy & Security, and Windows SmartScreen asks you to choose "Run
anyway". Each app carries its own copy of the CLI; the `hashstack` command
itself still comes from npm or a checkout. Your rule files have one owner:
if they already import a hashstack checkout's core, an installed copy (an
app or npm) leaves the rules setup to that checkout and says so, and a checkout
replaces an installed copy's import rather than adding a second one.

The Tauri app needs Node.js 22.20 or newer to run at all. The native app
doesn't need Node. With Node, it installs, updates and lists skills through
the pinned [skills CLI](https://github.com/vercel-labs/skills), as the other
versions do. Without it, a built-in installer does the same work and leaves
the same files and lock entries ([specs/rust-cli/installer.md](specs/rust-cli/installer.md)).
`HASHSTACK_INSTALLER=builtin` or `=npx` picks one. Both apps look for the first new-enough `node` on your `PATH`,
then on your login shell's `PATH` (so nvm, fnm and Homebrew installs are
found from a desktop launcher, even past an older distro Node), and
`HASHSTACK_NODE` overrides both. If the Tauri app finds none, or only one
that's too old, it says so.

To build installers yourself: `cargo tauri build` in `desktop/tauri` (needs
`cargo install tauri-cli`), or `cargo packager --release` in `desktop/gpui`
(needs `cargo install cargo-packager`). Both build the CLI first. For `cargo run` of the
native app, run `cargo build` in `rust` once first. For a
quick `cargo run` of the Tauri app, run `npm run build` at the root once
first: the app bundles that build. On Fedora, install
`webkit2gtk4.1-devel` (Tauri) and `libxkbcommon-x11-devel` (gpui); other
systems are listed in [Tauri's prerequisites](https://tauri.app/start/prerequisites/).
Packages built on a new distro need its new glibc; the release builds on
Ubuntu 22.04 so they run on older systems too.

## Custom folders

`hashstack folder` puts a saved profile's skills and rules in any folder, for
an app or a second account that should have its own set. This computer's own
setup stays as it is, and each folder can hold a different profile:

```sh
hashstack folder add ~/apps/design-agent/profile --profile app-design
hashstack folder list
hashstack folder apply ~/apps/design-agent/profile   # after the profile changes
```

The folder may already hold other files. hashstack adds `hashstack.json` and
`versions/`, and never reads or changes anything else there. Each version is
complete, with real files, exact commits and a hash for every file, and an
apply that fails leaves the one before it in use. Agents don't look inside
`versions/` by themselves: the program that uses the folder follows
`hashstack.json` to the current version
([the format](specs/folders/README.md#the-format)).

If the folder is an agent's own config folder, such as a second Claude account
you start with `CLAUDE_CONFIG_DIR`, name the agent and it can use the profile
as it is:

```sh
hashstack folder add ~/.claude-work --profile work --agent claude
```

Skills then go into its `skills/` and the rules into its `CLAUDE.md`
(`AGENTS.md` for Codex, `GEMINI.md` for Gemini). Your own skills, settings and
sign-in there aren't touched. If one of those skills or the rule file already
exists, the preview names it, and a copy goes into
`~/.config/hashstack/backups/folders/` before it's replaced. `folder remove`
takes out only what is still as hashstack wrote it. The config folders in your
home folder are refused: `hashstack profile use` sets those up.

With `--follow`, a folder is brought up to date without asking whenever a
hashstack command changes its profile, the pinned versions or your rules. It
is off unless you ask for it, `hashstack folder follow <path> on|off` changes
it later, and it never replaces something you changed in the folder yourself.

`folder add` asks whether to also put your own skills there, your connected
apps' skills, and the skills inside your Claude plugins. Each is off unless
you say yes, or name it: `--with own,apps,plugins`. Programs a skill needs, and
plugins' hooks, commands and servers, are left out, and the preview names each
one. MCP servers are never copied, because their settings hold keys.

The control panel and the native app list your folders under Profiles and
backups, and can add, change, update and remove them.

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

### Apps and routes

A target can say which ways of deploying it allows, and an app says which one
it uses, where it is built and where it goes:

```sh
hashstack deploy add web --method ssh-compose=/srv/apps --method dokploy
hashstack deploy app add shop --repo me/shop --build github:linux \
  --method ssh-compose --on web          # production, unless you add --env
hashstack deploy routes shop             # what else would work, and why the rest won't
hashstack deploy builds                  # where an app can be built
```

- **Build places:** GitHub's Linux, Windows and macOS machines, this computer
  (`here`), a target you allow it on (`--builds yes`, then `server:web`), or a
  self-hosted runner by its label (`runner:windows-ci`).
- **Methods:** `dokploy`, `ssh-compose` and `ssh-files`, or `publish` for a store
  or a registry, which needs no server. `--with` names a skill to follow.
- **`routes` asks GitHub** which runners the app's repository has, and never
  contacts a server. It knows a runner is offline or for another system, and that
  GitHub can't reach a private address.
- hashstack writes this down for your agents. It doesn't deploy anything itself.

## GitHub Actions runners

A personal GitHub account has no account-wide runners: each repository needs
its own. `hashstack runners` sets one up on a Windows machine you listed as a
deploy target, over SSH, with one command:

```bash
hashstack deploy add buildbox --kind windows-runner --host 192.0.2.10 --user me
hashstack runners add me/app --on buildbox     # then: runs-on: windows-ci
hashstack runners list                         # asked from GitHub, never stored
```

- **It sleeps after 7 days without a job**, and wakes by itself when one
  waits, within about 5 minutes. A systemd timer on the computer where you ran
  `add` looks every 2 minutes, so nothing wakes while that computer is off
  (Linux only so far; elsewhere, `runners wake`). `--keep-on` never sleeps.
- **Private repositories only**, and only `push`, `workflow_dispatch` and
  `schedule` on the default branch or a `v*` tag. Pull requests are refused.
- **One job at a time on a machine**, also across repositories.
- It needs [`gh`](https://cli.github.com), signed in, and an account that
  stays signed in on the Windows machine.

## Connected apps

Connected apps are optional apps by the same author that plug into your
agents (`hashstack connector`). They're never turned on by `init`, only listed. They're kept apart from the
categories ([stack/connectors.json](stack/connectors.json)), but use the same
source format and the same pinned install and disable steps:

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
| | app-stack, offered outside the presets | [app-stack](https://github.com/hashimkarim/app-stack) | MIT |
| hardware | kicad-happy (recommended), Wokwi simulation, kicad-happy + Wokwi + board debugger | [aklofas/kicad-happy](https://github.com/aklofas/kicad-happy), [wokwi/skills](https://github.com/wokwi/skills), [embedded-debugger-mcp](https://github.com/Adancurusul/embedded-debugger-mcp) (by hand) | MIT |
| academic | thesis-skills (recommended) | [thesis-skills](https://github.com/hashimkarim/thesis-skills) | MIT |
| documents | pdf-to-markdown (recommended) | [pdf-to-markdown](https://github.com/hashimkarim/pdf-to-markdown) | MIT |
| scraping | Scrapling (recommended) | [Scrapling](https://github.com/D4Vinci/Scrapling) | BSD-3-Clause |
| release | ci-optimization (recommended) | [ci-optimization](https://github.com/hashimkarim/ci-optimization) | MIT |
| | windows-runners, offered outside the presets | [hashstack](https://github.com/hashimkarim/hashstack) | MIT |

A licence or credit set on a single offer overrides its source's; the panel
and `status --json` show each skill's own.

hashstack's always-on rules live in their own repo,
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
