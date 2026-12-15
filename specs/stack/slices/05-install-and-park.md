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
  - `dropLock(name, run)`: runs `skills remove -g <name> -y` after a park
    move.
  - `listAvailable(repo, ref, run)`: parses `-l` output (used from slice 10).
  - `SKILL_NAME = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,99}$/` guards every argument
    that came from outside the manifest.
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
