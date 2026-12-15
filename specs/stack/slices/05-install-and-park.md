# 05 · Installer adapter, install record and park store

## Contract unlocked
- hashstack installs exact skills at pins and knows what it installed.
- Any skill outside plugin folders can be parked, unparked offline, deleted
  with a backup, and restored.

## Seam
- `src/skills-cli.ts`:
  - `install({repo, ref, names, scope}, run)`: runs
    `npx -y skills@<pin> add <tree URL> -g|-p -s <name>… -y`, with
    `cwd = project` for project scope and `--no-gitignore`. It diffs the root
    before and after to learn each `dir`.
  - `takeLockEntry(lock, name)` and `putLockEntry(lock, name, entry)`: the
    only code that reads or writes the skills CLI's lockfiles. They refuse
    unless the global lock says `version: 3` (a project lock, `version: 2`)
    and the entry has the probed shape. `skills remove` is never called: it
    deletes same-name folders in other agents' roots (slice 01 probe).
  - `listAvailable(repo, ref, run)`: parses `-l` output (used from slice 10).
  - Tests reach the fake `npx` the way `tests/cli.test.ts` already does: a
    copy of Node with the fakes beside it (`fakeBin` in slice 01), because
    `withOwnNodeFirst()` puts Node's own folder first on PATH.
  - `SKILL_NAME` (defined in `src/manifest.ts` since slice 02) guards every
    name before spawn.
  - Already there from slice 02: `SKILLS_CLI`, `treeUrl`, `parseListing`.
- `src/run.ts`: the `Runner` port, `(cmd, args, {cwd, env, stream}) → {code, stdout, stderr}`.
  Production uses `spawn` with `withOwnNodeFirst()`.
- `src/install-record.ts`: `record`, `forget`, `managed(home)`.
- `src/park.ts`:
  - `park(home, key)` and `unpark(home, parkId)`
  - `remove(home, id)`, which backs up then deletes
  - `restore(home, backupId)`
  - `listParked(home)`

  Rules are in data.md: never move a link's target, record and recreate other
  agents' links, `EXDEV` copy-verify-remove, refuse occupied targets, store
  outside reader roots.
- `src/lock.ts`: one exclusive writer lock under `~/.config/hashstack/`,
  taken by every command that writes skills or config. A stale lock (dead
  PID) is reported, not stolen silently.
- `hashstack park|unpark|delete|restore <id>` are added. The ids come from
  `hashstack skills`.
- The README gains a "Parking and deleting skills" section, written first.

## Human can run
In a temp HOME:
- install a fixture skill
- `hashstack park <id>`, then check it's gone from `hashstack skills` and the
  agent folders
- `skills update -g` under the fake CLI (or the network e2e): it stays parked
- `hashstack unpark` while offline
- `delete`, then `restore`

## Verification
- `tests/park.test.ts` covers:
  - folder skill
  - link-only skill
  - other agents' links recreated
  - dangling link
  - occupied target refused
  - cross-device fallback (simulated `EXDEV`)
  - delete backs up and restores byte-identical
  - the park folder sits outside every root
  - parking twice is a no-op
  - the lockfile entry is taken out on park and put back byte-identical on
    unpark; an unknown lock version refuses before anything moves
  - an independent same-name folder in another agent's root survives park,
    unpark and delete
- `tests/skills-cli.test.ts` covers:
  - argv shape, scope and cwd
  - `::` names reach `-s` and the right `dir` is recorded
  - names failing `SKILL_NAME` are refused before spawn (including a
    Windows-metacharacter case)
  - a missing skill after install fails loudly
- The network e2e from slice 01 now runs through these modules.

## Delegated decisions
- Backup folder naming.
- The lock file format.

## Must stay green
`enable`/`disable` keep working. They can call the new `install`, but their
behaviour is unchanged.

## Feedback that would change this
The user wants parked skills stored per agent rather than in one store.
