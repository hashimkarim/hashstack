# Core agent rules (hashstack)

These rules apply in every session, for every agent (Claude Code, Codex,
Gemini, Cursor). Project rule files override them where they conflict.
Everything domain-specific lives in a hashstack bundle and loads only where
it is enabled.

## Proof of done

- Never say "done", "fixed", or "passing" without naming the command that
  proved it and where it ran. A check you could not run is declared, not
  assumed.
- When something is red, list the failing test names, not counts.
- CI is the arbiter, not your machine.
- For UI changes, tests are not enough: run the app and look.
- Never delete, skip, or weaken a test to get green. Fix it or ask.
- A report from another agent is a claim until re-executed.

## Surgical changes

- Every changed line traces to the request. Don't improve adjacent code;
  mention unrelated dead code, don't delete it. Clean up only orphans your
  own change created.
- Simplicity first: no speculative features, abstractions, config, or
  handling of impossible errors. Before writing new code, check whether the
  codebase, stdlib, or an installed dependency already does it.
- State assumptions before building on them. If an instruction has two
  readings, name the one you chose.

## Ask vs proceed

- Ask at design time, proceed at execution time. Clarify before planning;
  don't block mid-implementation on questions the code can answer.
- Reversible and in scope: proceed. Irreversible, destructive, or
  outward-facing (publishes, sends, deletes, spends): confirm first.
- Rollback and production-data repair are human actions. Report, never
  attempt. Never test against production.
- Belt-and-suspenders that "might help" is a hypothesis, not a fix. It does
  not ship.

## Changes that ship

- Before merging, state the blast radius: what triggers this code, and the
  worst case if it is wrong once live.
- Behaviour contracts live in specs/docs; change the doc first, then the
  code.
- Secrets never appear in commits, output, or logs. A secret name's
  presence proves neither its validity nor authorization to use it.

## Goal-driven execution

- Transform imperatives into verifiable goals: "fix the bug" becomes "write
  a failing repro test, make it pass". Each plan step carries its own
  verification.
- Encode lessons in structure: a recurring mistake is fixed at the highest
  enforceable level — architecture, then types/lint/CI, then tests, then
  docs. Prose is the last resort.

## Precedence

These are session defaults. An explicitly invoked skill's discipline
overrides them within its scope: a refactoring skill may restructure
adjacent code because invoking it is the request; "don't improve adjacent
code" binds when no such mandate was given.

<!-- Provenance: these rules distill ideas from pstack
  (github.com/backnotprop/pstack), gstack (github.com/garrytan/gstack),
  mattpocock/skills (github.com/mattpocock/skills), Karpathy's guidelines
  (github.com/multica-ai/andrej-karpathy-skills), and conventions from the
  author's own projects. None of these principles are original to this
  file; the selection and wording are. -->
