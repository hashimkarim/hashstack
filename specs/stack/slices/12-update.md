# 12 · Update when behind

## Contract unlocked
The explorer and CLI show when a skill is behind its pin or its upstream, and
update it on request.

## Seam
- `src/inventory.ts`:
  - fills `behind` for managed skills when `installed.json`'s ref differs
    from the manifest pin (after a manifest bump);
  - for your own lock-tracked skills, shows "upstream unknown" unless the
    lock names a source;
  - plugin rows show Claude's version and offer `claude plugin update`.
- `hashstack skill update <id>`:
  - **managed skill:** reinstalls at the new pin, keeping park state (a
    parked skill updates its stored copy and stays parked);
  - **your own tracked skill:** `skills update -g <name>`, labelled as
    unpinned;
  - **plugin:** `claude plugin update`, then the drift check.
- Panel: an "Update available" filter, with an Update action in row detail.

## Human can run
- Bump a fixture source's pin in a temp manifest: `hashstack skills` shows
  behind, and update moves it.
- With a parked skill: it updates and stays parked.

## Verification
- Tests for each owner kind.
- A parked managed skill updates and stays parked.
- No update ever moves past the manifest pin for managed skills (asserted on
  argv).
- Visual: the `explorer-update` shot, then `screenshot-critique`.

## Delegated decisions
Whether `hashstack update` (git pull plus rewire) also offers skill updates.
Default: it prints a count only.

## Must stay green
Pins CI and the explorer.

## Feedback that would change this
The user wants automatic updates. That would conflict with "versions move
only when the manifest moves", so it needs a decision first.

## Outcome

`hashstack skill update <id>` updates one skill by its `hashstack skills` id,
and the explorer's row sheet has an Update button that runs it
(`skill-update {id}`). Which update runs depends on the skill:
- **A skill hashstack installed** is installed again with `add <tree URL at
  the pin> -s <name>`, the call apply makes. It never runs `skills update`.
- **A parked one** is unparked, installed and parked again.
- **Your own lock-tracked skill** runs `skills update -g <name> -y`.
- **A plugin skill** runs `claude plugin update <plugin>`, then the drift
  check.

`skills --json` rows gain `behind` and `tracked` (data.md).
`skills --behind` and the panel's "Update available" filter list the
behind rows.

Tests are in `tests/update.test.ts`, one per owner kind:
- The npx argv is asserted exactly: the manifest's pin by commit, and no
  `update` call for managed skills.
- A failed update keeps the old commit.
- A parked skill updates and stays parked. The parked lockfile entry is the
  new version's, nothing is in place, and unparking restores it.
- Your own skill updates through one named `skills update`.
- A plugin update re-parks a skill it brought back, and Claude's files stay
  untouched.
- A connector's skill updates to the connector's pin.
- Two picks that share a folder: the one in place updates, and its parked
  partner keeps its own record.
- `hashstack update` counts behind skills and updates none.

`tests/explorer.test.ts` covers the panel action's id check.

Calls this slice made where the spec was silent:
- **The CLI spelling is `skill update <id>`**, singular, as the seam names
  it. It sits beside `skills show <id>` and the read-only `skills
  [--behind]`.
- **Behind** means the commit in the install record isn't the current pin of
  the ref's source (manifest or connector). A show-all pick has its source's
  pin, like an offer; the test for slice 10's shared folder caught that.
  Parked rows can be behind too. Inventory still doesn't load the manifest: `cli.ts` passes
  `pins` and `tracked` into `scan`.
- **Only global installs are covered.** Try's project installs live in
  installed.json `projects`, which apply never plans, so they don't show as
  behind and `skill update` doesn't offer them. Trying again installs the
  current pin.
- **A managed update writes the record after the install**, not before as
  apply's install adapter does. A failed install then leaves the old commit
  recorded, and the row stays behind. A skill already at its pin runs
  nothing.
- **A parked update** runs unpark, install, then park, all under one writer
  lock. After a failed install it is parked again, and the install's error is
  the one reported (unverified against a real failed `add`). A crash between the
  steps leaves the skill live. The next apply parks it again because it is
  managed and unselected, or a hand park, and a category's pick is never
  parked.
- **Which record a folder belongs to.** A parked row takes its ref from its
  park's `managed`. A live row uses slice 10's rule: of two picks that share a
  folder, the one in place owns it.
- **Your own skill:**
  - Exactly one name, from its lockfile entry, checked against `SKILL_NAME`,
    and never `--bypass-audit`.
  - Global lockfile only.
  - A lockfile in a format hashstack hasn't seen lists nothing, so read-only
    commands keep working.
  - Parked own skills have no entry, so they aren't offered ("unpark it to
    update it").
  - One without a source is refused as "upstream unknown".
  - Probed with the real CLI in a temp HOME (probes.md, slice 12 rows): the
    named form touches one skill and stays at its locked commit.
- **Plugins:**
  - **No `-y` on `claude plugin update`.** That flag accepts a command the
    marketplace declares, which is for a person to accept. Without a terminal
    Claude refuses and says why.
  - **The drift check re-parks at once,** so "updates and stays parked" holds
    for plugins too, and apply stays empty.
  - **Update is offered on every plugin row.** hashstack can't know offline
    whether a plugin is behind. The panel disables it when Claude's state is
    unknown.
  - **Where Claude's version shows.** The CLI's `skills` text shows it
    (`plugin <id> <version>`), and in the panel the sheet's plugin card already
    shows it.
- **The "Update available" filter counts managed skills that are behind
  only.** That is the only certain signal.
- **`hashstack update` prints a count only** (the delegated default). It
  starts no `claude`, and versions still move only on request. `stack apply`
  still doesn't reinstall a skill whose pin moved.
- **Panel layout:**
  - The filter is a checkbox beside "Duplicates only". At 1400 px both
    checkboxes now sit on their own line under the selects. In the narrow
    layout they share one line.
  - Rows behind their pin carry an outlined "Update available" chip, in the
    style of the state chips.
  - The sheet adds a Version fact (installed commit) or an Upstream fact
    (source, or "Upstream unknown").
  - Update is an outline button.
  - The confirm says that edits to the folder are lost. It isn't styled as
    destructive: Delete is the destructive action.
- **The fakes:**
  - The fake npx's `update` honours named skills.
  - The fake `claude` gains `plugin update <id>`. It moves the plugin to a
    version the test stages in `~/.claude/fake-plugin-next.json`.

Not done, or unverified:
- **The `modified` state** (slice 04 pointed it here) isn't built; the slice
  doesn't name it.
- **The real `claude plugin update`** wasn't run. Its argv comes from Claude
  Code 2.1.346's `--help`, and the fake follows slice 01's recorded update
  layout.
- **Windows** is still the declared gap.
- **gpui tests weren't run.** No JSON gpui reads changed: `status --json` is
  untouched.

Visual review:
- **Compare against before-12: accepted.** The detail sheets differ only by
  the Update button and the Version fact. The full pages differ by the filter
  row (the checkboxes wrap to a second line at 1400 px), the chip, and the
  capture time of the deleted skill.
- **Two unprimed critiques ran.** Fixed from them:
  - "Update available" drawn in link blue looked clickable; it is now a chip
    in the table row and plain text in the sheet's Version fact.
  - The primary Update button competed with the Park note; all Update buttons
    are now outline.
  - Two Unpark/Update primaries side by side on parked rows.
  - The ambiguous "pin X (now Y)" wording in the confirm.
  - The plugin version repeated in the sheet.
  - The pin repeated in the Version and Source facts.
  - Awkward "unpinned" wording.

  A third unprimed pass, on the final set, raised one new in-scope point:
  `skills update` in the Upstream fact is now set as code. Its other notes
  repeat the items above.

  Left as they are, with the reason:
  - The Update confirm isn't destructive-styled (see above).
  - The source is named both by repo and by source id. The repo is what
    installs.

  Everything else they raised predates this slice and is on slice 09's
  accepted list:
  - the sidebar background stopping;
  - "D…" and paths breaking in the narrow layout;
  - the Active/Parked emphasis;
  - reader icon slots;
  - "≈ 0 always loaded" for a parked skill;
  - the Delete note;
  - the faint "Add folder" button.
