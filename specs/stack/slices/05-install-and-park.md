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

## Outcome

Built as specified, with these calls where the slice was silent. Each needs
an entry in decisions.md from the integrator.

- **Ids.** `park` takes `<root>:<folder>`, for example `agents:write-docs`.
  `unpark` and `delete` also take a park id, and `restore` takes a skill
  backup id (`<stamp>-<parkId>`). `parkIdOf` gives the same 12-hex id as
  slice 04's `idOf`. When the two slices meet, `park <id>` should resolve a
  `hashstack skills` id through `scan()` and `keyOf(row)`. Project skills can
  be parked through the module, but the CLI doesn't take project ids until
  `stack-config.ts` and its `checkProjectDir` exist.
- **Reader roots.** `park.ts` holds a five-root copy of slice 04's `ROOTS`
  table, in the same shape. It is replaced by an import from `readers.ts`.
- **Delete is park plus a move.** The whole park folder moves into
  `backups/skills/<stamp>-<parkId>/`, and the install record entry goes with
  it. Restore moves it back and unparks, so a restore lands where the skill
  was, with its links and lockfile entry, as an active skill.
- **Lockfile position.** `lockEntry.index` keeps the entry's place, so park
  then unpark leaves the lockfile byte-identical (data.md).
- **Only the CLI's own folder has a lockfile entry.** Only a real folder in
  root `agents` (global or project) is matched against the lockfile, by
  `folderOf(name) === dir`. A same-name folder in `~/.gemini/skills` never
  takes the CLI's entry.
- **Linked roots refuse.** If a skill root, or any folder between HOME and
  the park store, is a link, park refuses, because files there belong to
  whatever the link points at.
- **`restore` is shared.** An id of the form `<stamp>-<12 hex>` restores a
  skill. Any other id goes to the existing rule-file restore, unchanged.
- **`enable` keeps its own spawn.** The existing enable test asserts
  `add -g <url>` from its own fake, while `install()` emits
  `add <url> -g|-p` (the fixture fake reads the source first). Moving
  `enable` to `install()` would have changed that test, and slice 08 deletes
  `enable` anyway. The two share `run.ts`'s `withOwnNodeFirst`.
- **Writer lock.** The lock is `~/.config/hashstack/writer.lock` holding
  `{pid, command, startedAt}`, taken with `O_EXCL`. A live holder gives
  "busy". A dead holder's lock is reported along with the path to delete,
  and is never taken over. Only the new commands take it here; slice 07's
  executor takes it for `stack` commands.
- **`-p` works with the real CLI.** The network e2e installs into a project
  through `install()` with `-p` and the project as cwd, and HOME stays
  byte-identical.
- **A folder that was already there needs proof.** After an install, a
  folder that existed beforehand counts only if the lockfile now records this
  repo and commit for that name. The CLI skips unknown names and still exits
  0, so without this check a user's own folder would be recorded as
  installed.
- **A park that fails before its move leaves no record.** The `meta.json`
  that the call wrote is removed, so the skill isn't listed as parked.
- **An unknown lockfile version refuses every `agents`-root park,** even of
  a skill the lockfile doesn't track, because a lockfile hashstack can't read
  can't be shown to be safe to leave alone.
- **Plugin keys are refused** with a clear message until slice 06.
- `park` with no id lists parked skills and skill backups and exits 0.
  `unpark`, `delete` and `restore` with no id print the same list and exit 1.
