# 07c: Claude plugin facts in health

Split from the canonical 07: the only part that starts `claude`. Depends
on 07a. Unblocks 09, W1b's plugin segment, W4c.

## Contract unlocked

Plugin conflicts (the frontend-design skill vs the frontend-design Claude
plugin), plugin skill cost for the ruler (D5), and skills re-enabled by a
plugin update, from one `claude plugin list --json` per health run.

## API seam

- `src/health.ts` `plugins` per [data.md](../data.md): `state: "ok"` with
  `conflicts` (manifest `conflicts[].plugin` where Claude reports the
  plugin enabled and the conflicting skill is enabled), `cost` (per plugin:
  skills, bytes, tokens, using `skillDirs` and `tokenBill` from
  `src/inventory.ts`) and `reenabled`; or `state: "unavailable"` with a
  reason when `claude` is missing or fails. The rest of health still
  answers.
- Attention kind `pluginConflict` with one fix: a `changes-apply` body
  that disables the conflicting skill.
- `src/profiles.ts` `profileConfig`: one warning per saved plugin that is
  no longer installed (D11), shown by the profile-use preview.

## What the human can run or see

In the `conflicts` scenario, `node src/cli.ts health` lists "frontend-design
is loaded twice: the skill and the Claude plugin" with "Disable the skill";
`--json` has the plugin cost rows.

## Verification

- New: `tests/health.test.ts` "a plugin conflict appears only when Claude
  reports the plugin enabled", "plugin cost sums each plugin's skills",
  "claude missing makes plugins unavailable and the rest still answers",
  "claude is asked once per health run" (fake `claude` call log).
- New: `tests/profile-cli.test.ts` "switching to a profile that names an
  uninstalled plugin warns and skips it".
- Goldens: `health.json` in `conflicts` and `protected` (unknown plugin
  state).

## Delegated decisions

Wording of the unavailable reason.

## Must stay green

All standing gates. Plugins only through `claude plugin`; never read or
write `installed_plugins.json` beyond today's fallback read.

## Feedback that would change it

If `claude plugin list --json` gets slow on real profiles (research R3
measured an empty one), health may cache its answer for the panel session;
that is a data.md change first.
