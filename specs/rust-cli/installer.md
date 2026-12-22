# The built-in skills installer (Rust only)

The Rust command line can install, list and update skills itself, so the
native app works on a computer with no Node. It does what the pinned
`skills@1.11.0` (vercel-labs/skills, MIT) does for the three calls
hashstack makes, and nothing else:

| hashstack calls | The built-in installer |
|---|---|
| `add <tree-url> -g\|-p -s NAME… [--no-gitignore] -y` | installs those skills at that commit |
| `add <tree-url> -l` | lists the skills in a repo at a commit |
| `update -g NAME -y` | reinstalls one tracked skill if it changed or went missing |

## When it runs

- `HASHSTACK_INSTALLER=builtin` always uses it, and `=npx` never does.
- Unset: npx when a Node new enough for the skills CLI is found (exactly as
  before), else the built-in installer, which replaces today's "hashstack
  needs Node.js" error.
- The TypeScript command line always uses npx.

So nothing changes on a computer with Node, and the test suites and parity
soak, which compare npx calls, keep their meaning.

## What it copies from skills@1.11.0

Traced from the package source and checked against the real tool by
`tests/installer-parity.e2e.ts` (below).

- **Agents.** It uses the same table of agents: name, project folder, global
  folder, how each is detected. Targets are the detected agents plus the
  "universal" ones that read `.agents/skills`. If no agent is detected, all
  of them are targets. The host-agent variables are ignored, as hashstack
  already strips them.
- **Placement.** The real folder goes in `.agents/skills/<folder>`. Other
  agents get a relative symlink (a junction on Windows, which needs no admin
  rights), or a copy when all targets share one folder. A project install skips agents whose top
  folder is missing from the project. Claude Code's folder is always made.
- **Folder names.** The tool's `sanitizeName`: lowercase, NFC, runs of
  `[^a-z0-9._]` become `-`, leading and trailing `.` and `-` trimmed, 255 at
  most.
- **Discovery.** A root SKILL.md, then the priority folders (`skills`,
  `skills/.curated`, `.experimental`, `.system`, the agents' folders),
  depth 3, then a full walk to depth 5. Frontmatter needs `name` and
  `description`. `-s` matches the frontmatter name: case-insensitive, then
  with spaces and underscores read as `-`. Glob selectors are not used by
  hashstack and are refused.
- **Files.** Everything except `metadata.json`, `.git`, `__pycache__` and
  `__pypackages__`. Modes are kept (`& 0o777`). Symlinks are followed only
  inside the repo.
- **Lock files.** The same paths, the same shape, keys sorted, 2-space
  indent, trailing newline, written atomically. `skillFolderHash` is the
  folder's git tree SHA from GitHub's tree API, else the tool's sha256 file
  hash. `computedHash` is that sha256 file hash.
- **GitHub API credentials.** API calls go out without credentials first.
  When GitHub refuses one (hourly limit spent, 401, 404), it is retried
  with `GITHUB_TOKEN` or `GH_TOKEN`, then through `gh api`, and once the
  limit is spent, later calls skip straight to those. Without this, a
  rate-limited install would record the sha256 hash where the tool, using
  the user's `gh` login, records the tree SHA, and every later update
  would reinstall. The token goes only to API calls, never to codeload or
  raw: to `api.github.com`, or to the loopback test server when
  `HASHSTACK_FETCH_BASE` is set. `gh` is never run in that case.
- **Update.** It never moves past a commit. A ref that is a branch, or no
  ref, is resolved to its latest commit through GitHub's API, as the tool
  does through git.

## Where it differs, on purpose

- **No git needed.** It downloads GitHub's tarball of the commit
  (`codeload.github.com`) instead of cloning. Submodules aren't fetched.
  The tool fetches same-host submodules. No pinned skill uses them.
- **No telemetry and no audit calls** to skills.sh. The tool sends the
  repo, skill names and agents on every install, and asks skills.sh for a
  security rating, which it prints as a box. hashstack's own checks
  (`health`, pins) are unchanged.
- **Short output.** One line per skill installed, instead of the tool's
  drawn boxes. hashstack reads results from disk and the lock, never from
  this text.
- **Only the URLs it needs:** the tarball, the tree API and the commits API
  for a repo at a ref. `HASHSTACK_FETCH_BASE` sends them to a loopback
  server in tests, as it already does for SKILL.md fetches.
- **No redirects**, as for every hashstack fetch. A renamed repo fails
  with "GitHub could not be reached" where the tool follows GitHub's
  redirect. The weekly pin check catches a renamed manifest source.
- **Update needs GitHub's API.** When the tree or commit can't be had from
  it (even with credentials), update fails and says so. The tool falls back
  to a git clone.
- **The tool's own config files** (`~/.config/skills/config.yaml`,
  `./skills.config.yaml`: agent lists, mode, excludes) are not read.
- **Project installs that target Eve are refused.** For Eve the tool
  rewrites SKILL.md's frontmatter with the `yaml` package's formatting,
  which isn't built in. That covers an Eve project, and also a project
  install on a computer where no agent is found: the tool then installs for
  every agent, and writes Eve's folder even where the project has none. The
  message says to set up an agent, install Node, or set
  `HASHSTACK_INSTALLER=npx`. Global installs never target Eve.
- **The archive is unpacked strictly.** An entry that would go through a
  link unpacked before it, or land on an earlier entry, fails the install,
  as does more than 2 GiB unpacked. A git checkout can't produce the first
  two except on a case-insensitive disk, where the tool's clone would
  write through the link.

## How sameness is proved

- `tests/installer.test.ts` (Rust binary only, offline): a loopback GitHub
  serves tarballs and API answers built from `tests/fixtures/stack/sources/`.
  It checks placement, links, both lock files, listing, update at a branch
  (changed and unchanged), the credential retry and the hash fallback, and
  failures (no such skill, GitHub unreachable, a path escaping the repo, a
  symlink pointing out of it, entries written through an earlier link).
- `tests/installer-parity.e2e.ts` (network, opt-in with
  `HASHSTACK_E2E_NETWORK=1` and `HASHSTACK_TEST_BIN`): the same hashstack
  command in two throwaway HOMEs with the same agent folders, one with
  `HASHSTACK_INSTALLER=npx` (the real `skills@1.11.0`) and one with
  `=builtin`. It compares every file, mode, link target and lock entry
  (times excepted) for four presets of different shapes, a project
  install, the full `sources --all` listing and an update of a stale skill.
  It runs weekly in CI's `pins` job. Before it was written, the same
  comparison passed for all 13 presets in the manifest.
