# Custom folders: a profile's skills and rules in any folder

`hashstack folder add <path> --profile <name>` puts a saved profile's skills
and rules in a folder you choose, for a program that loads them from there.
This computer's own setup stays as it is: the active profile, the agents'
folders and their plugins don't change. Different folders can hold different
profiles.

## Next Agent Prompt

**Status, 2026-12-22:** slices 1 to 5 are done: both CLIs
(`src/folders.ts`, `src/folder-agent.ts`, `src/folder-copies.ts`, the same in
`rust/src/`, and `tests/folders.test.ts`), the panel
(`web/src/components/folders.tsx`) and the native app
(`desktop/gpui/src/folders.rs`). Pick up the first open slice
below, and update this section before you end your pass.

- [x] 1 The versioned layout, in any folder, in both CLIs
- [x] 2 An agent's own layout: `skills/` and its rule file straight in a
  config folder such as a second `CLAUDE_CONFIG_DIR`. Only what hashstack
  wrote is ever changed. A file or skill already there needs a preview, a yes
  and a backup before it is replaced
- [x] 3 Asking, at `folder add`, whether hashstack should also manage Claude
  plugins, connected apps and skills it didn't install. Three separate
  answers, all off by default
- [x] 4 Following: `--follow` keeps a folder up to date when its profile
  changes. Off by default
- [x] 5 The panel and the native app: a part of Profiles and backups that
  lists the folders and adds, changes, updates and removes them
- [ ] 6 A profile received by device sync can be aimed at a folder; it waits
  for a yes on that computer unless the owner chose otherwise
- [ ] 7 MCP servers in an agent's own layout, asked for like the rest (F11).
  *Proposed:* ask the user before building it

## Decisions

| # | Decision | From |
|---|---|---|
| F1 | A person can add custom paths, each with a profile | User, 2026-12-22: "we need to be able to add custom paths" |
| F2 | Any folder, with files in it or not, agents' config folders included | User, 2026-12-22: "nah let us do any folders" |
| F3 | Plugins, connected apps and skills hashstack didn't install are left out unless the person says yes when asked | User, 2026-12-22: "ask if they want to allow hashstack to manage these also. dont do it by default but offer the option" |
| F4 | A mode that keeps a folder up to date | User, 2026-12-22: "add sync mode or something idk". `--follow`, off by default, is my proposal |
| F5 | Only a drive's root and hashstack's own config folder are refused | Proposed. The versioned layout adds two names and touches nothing else, so any other folder is safe |
| F6 | Sign-in files, settings and history in a folder are never read, copied, backed up or deleted | Agreed with the first program that reads these folders |
| F7 | Rule files are written out in full: an import of hashstack's rules or your personal rules becomes the text itself, because the reader may not see the rest of the disk. A line that imports any other file is left out and named | Proposed |
| F8 | Pins come from this hashstack's manifest, so a folder's skills move only when it is applied again | Proposed |
| F9 | An agent's own layout is for a second config folder. The ones in your home folder (`~/.claude` and the like) are refused, because hashstack already sets those up and two owners would undo each other | Proposed |
| F10 | A file or skill that isn't as hashstack wrote it is copied to a backup before it's replaced, and is left where it is by `remove` | Proposed, from F2 and F6 |
| F11 | MCP servers are added one by one, by name, through the agent's own command (`claude mcp add-json` with `CLAUDE_CONFIG_DIR` set), not by linking its settings file. Claude keeps servers and the sign-in in one file, so a link would make both folders the same account. A server whose settings hold a value that looks like a key is left out and named, unless that value is a variable such as `${API_KEY}` | *Proposed*. User, 2026-12-22: "cant we symlink or something?" |

## The format

```
<path>/
  hashstack.json        which version is current; replaced last, in one rename
  versions/<id>/
    manifest.json
    skills/<folder>/…
    rules/CLAUDE.md, AGENTS.md, GEMINI.md   those the profile has
```

`hashstack.json`:

| Field | Meaning |
|---|---|
| `formatVersion` | `1` |
| `madeBy` | `"hashstack"` |
| `current` | the id of the version to load |
| `previous` | the id of the one before it, or null |
| `manifestSha256` | sha256 of the current version's `manifest.json` bytes |

`manifest.json`:

| Field | Meaning |
|---|---|
| `formatVersion` | `1` |
| `id`, `created`, `profile` | this version's id, when it was written, and the profile's name |
| `skills` | `{ ref, name, folder, repo, commit }` for each: `folder` is the one under `skills/`, `commit` the exact 40-hex commit |
| `rules` | `{ agent, file }` for each rule file |
| `leftOut` | `{ kind, name, reason }` for each thing in the profile that isn't here; `kind` is `skill`, `manual`, `program`, `connector`, `plugin` or `import` |
| `files` | `{ path, sha256, bytes, executable }` for every file in the version except `manifest.json`, sorted by path |

- `path` is relative to the version's folder with `/` between names. The sort
  compares UTF-16 code units, as JavaScript's `<` does.
- `sha256` is lower-case hex over the file's bytes and nothing else.
- `executable` says whether the file should have its owner's execute bit;
  always false on Windows. Set it from here when you copy a file, and don't
  compare it with the disk: some drives mark every file executable, or none.
- Folders are made with mode 700 and files with 600, or 700 when executable.
- There are never links in a version.
- A version is never changed once its name has no `.part`.
- New fields may be added within format 1. A change that would make an old
  reader load the wrong thing raises `formatVersion`.

**Reading it.** Read `hashstack.json` once, use that version for the whole
run, and check the files against `files`. Only the current version and the
one before it are kept, so copy it first if a run may outlive two applies.
The hashes show that the files are the ones hashstack wrote. They don't
protect against someone who can rewrite the manifest too.

## An agent's own layout

`hashstack folder add <path> --profile <name> --agent claude|codex|gemini` is
for a second config folder, such as one you start Claude with through
`CLAUDE_CONFIG_DIR`. The agent reads it as it is, so there are no versions:

```
<path>/
  hashstack.json        what hashstack put here
  skills/<folder>/…     beside any skills of your own
  CLAUDE.md             or AGENTS.md, GEMINI.md: that agent's rule file only
```

This `hashstack.json` has `formatVersion`, `madeBy`, `created`, `profile`,
`skills`, `rules`, `leftOut` and `files` as above, with paths from `<path>`.
It has no `current`, so a program that follows versions stops here. It adds:

| Field | Meaning |
|---|---|
| `layout` | `"agent"` |
| `agent` | whose folder it is |
| `backups` | ids of the backups made here, under `~/.config/hashstack/backups/folders/` |
| `was` | only while an apply is running: the files of the one before it. Finding it later means that apply was cut short |

- A skill's folder, or the rule file, counts as hashstack's only when every
  file in it is one that `files` or `was` lists, unchanged, with no link.
- Everything is fetched, and every backup made, before anything changes.
  Skills are then swapped one at a time. An apply cut short is finished by
  the next one.
- If `skills` is a link, the command stops: writing there would change the
  folder it leads to, which may be your real one.
- One folder has one layout. Remove it first to change that.

## Asking for more

A profile's folder holds what the profile picks. `folder add` also asks,
once and one by one, whether to put these there. Each is off unless you say
yes; `--yes` doesn't answer them, and `--with own,apps,plugins|none` does:

| | What is added |
|---|---|
| `own` | your own skills: those in this computer's skill folders that hashstack didn't install and the profile hasn't disabled |
| `apps` | the skills of the profile's connected apps, at their pinned commits, listed in `skills` like any other |
| `plugins` | the skills inside the Claude plugins the profile has on. Not their hooks, commands, agents or servers |

Your own and plugins' skills have no pinned commit, so they are copied as they
are on this computer. `manifest.json` (or an agent's `hashstack.json`) lists
them in `copiedSkills`, only when there are any: `{ name, folder, from,
sha256 }`, where `from` is `"own"` or the plugin's id and `sha256` is over the
canonical JSON of its files' `path`, `sha256` and `bytes`.

- Left out of a copy: `.git`, `node_modules`, `__pycache__`, `.DS_Store`, and
  `.env` files, which usually hold secrets.
- A skill is left out, with the reason, when it holds a link, has no
  description, uses a folder something else has, or is over 2,000 files or
  32 MiB. The profile's picks come first, then your own, then plugins'.
- **MCP servers are never included.** Their settings hold keys, and in a
  second Claude folder they live in the same file as the sign-in (F6).

## Following

`folder add … --follow`, or `folder follow <path> on|off` later. After a
hashstack command that changed something and succeeded, each following folder
that is behind its profile is applied without asking. That covers a saved
profile, an update of hashstack's pins, and new rules. There is no background
process, so nothing moves until a hashstack command runs.

- It never replaces anything a person changed. A damaged folder, or an
  agent's folder where something would need a backup, is left as it is, and
  the command says to run `folder apply`.
- A following folder that can't be updated is named in a line of its own. It
  never makes the command that ran fail.
- It follows the *saved* profile. Changes to your active setup reach it when
  you save them.

## Contracts

- Installing happens in a throwaway home, with every variable that points an
  agent's folder elsewhere taken out. Nothing is written to a real agent
  folder.
- A failed or interrupted apply leaves `hashstack.json` on the version it
  named before.
- `versions/` is only used when everything in it is hashstack's own; if it
  holds anything else, or `hashstack.json` is someone else's, the command stops.
- Both CLIs write the same bytes, apart from the id and the time.
