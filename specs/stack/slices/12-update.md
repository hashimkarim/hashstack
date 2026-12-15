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
