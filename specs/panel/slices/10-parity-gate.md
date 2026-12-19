# 10: Cross-surface parity gate, then close the spec

Depends on every slice. The last slice.

## Contract unlocked

Proof that the CLI, the panel's HTTP API and gpui behave the same for the
same intent, and that every inventory gap is closed or deliberately not
done.

## API seam

- `tests/panel-parity.test.ts`: one case per action in `ACTIONS` and per
  kind of unsaved change, done three ways: the command a person types, the
  real `hashstack ui` server (`/api/preview`, then `/api/action`), and the
  native app's own `Command::of`, `Cli::preview` and `Cli::run`. Each starts
  from the same HOME, put back at the same path, and must give identical
  steps, an untouched HOME after the preview, and an identical `status
  --json` and identical files after the run. A refusal reads the same in all.
- `desktop/gpui/tests/parity.rs`: started by cargo it runs that suite and
  names itself as the native app; started by the suite it does the app's part.
- [inventory.md](../inventory.md) "Gap ownership" table: every row's
  status filled in as done (with the test that proves it) or not doing
  (with the decision).

## What the human can run or see

`node --test tests/panel-parity.test.ts` prints one line per case and
surface; `cargo test --test parity` in `desktop/gpui` adds the native app. The inventory's gap table is fully resolved.

## Verification

- The parity suite green on Node 22.20, 24 and 26; the gpui parity test
  green in the `desktop` job.
- Every standing gate green on CI (CI is the arbiter).
- A final review pass: run the review skill (refactor-change, code-review,
  write-docs) over the whole feature diff.
- Visual: a whole-frame compose pass. For each W page, run the
  compare-screenshots skill: final shot vs `assets/target/*` (whole frame,
  no crop) and vs the matching `assets/before/*`; then the
  screenshot-critique skill, unprimed, on the final set as the last check.

## Delegated decisions

Case list format; how the gpui test binary is invoked from Node (or the
reverse).

## Must stay green

Everything.

## Feedback that would change it

A parity failure is a bug in the surface that differs, never a reason to
relax the case.

## Then

1. H5: state the blast radius (README "Blast radius") to the user before
   publishing. Publish only when the user says "push to main".
2. Run the close-spec skill: archive `specs/panel/` to `specs/done/panel/`
   as a rationale record.
