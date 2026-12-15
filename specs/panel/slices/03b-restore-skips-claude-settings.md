# 03b: Rule-backup restore never writes ~/.claude/settings.json

Depends on 02 (and 03a for the preview field, which may land first or
after: the `excluded` field is in data.md either way). Small; parallel
with everything after 02.

## Contract unlocked

The standing firewall holds for rule-backup restore (research F1, D10).

## API seam

- `src/profiles.ts` `restore(home, dir, id)`: skips `.claude/settings.json`
  in the `present` loop and the `absent` loop. `BACKED_UP` is unchanged
  (firewall): backups still capture the file, so a person can copy it by
  hand.
- A named constant beside `BACKED_UP`, `NEVER_RESTORED =
  [".claude/settings.json"]`, is the one owner of the exclusion; the
  preview reads it.
- `hashstack restore <rule-backup-id> --dry-run --json`: `Steps.excluded`
  lists "~/.claude/settings.json is backed up but never restored:
  hashstack doesn't write Claude's settings".

## What the human can run or see

`node src/cli.ts restore <id> --dry-run --json` in a demo HOME shows the
exclusion line.

## Verification

- New: `tests/profile-cli.test.ts` "restore leaves ~/.claude/settings.json
  byte-identical when the backup has it" and "…when the backup lacks it
  and the live file exists" (absent branch: the file is not deleted).
- New: `tests/profile-cli.test.ts` "the restore preview lists the
  exclusion".

## Delegated decisions

Wording of the excluded line, from words.md terms.

## Must stay green

All standing gates; `BACKED_UP` byte-identical (a test may assert its
contents).

## Feedback that would change it

If the user wants settings.json restorable, that is a firewall change and
goes to the human, not into this slice.
