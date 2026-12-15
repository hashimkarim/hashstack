# 05a3: Spike: what PATH a desktop-launched app sees

Split from the canonical 05a. Depends on 02. Parallel early. Unblocks 07b.

## Contract unlocked

How `needs.ts` words `cantCheck` when the CLI runs under a desktop launch,
whose PATH may lack the user's shell additions (no login-shell lookup,
by decision).

## API seam

Throwaway: launch the Tauri app from the desktop menu (Linux; macOS and
Windows if a machine is at hand) with a debug build whose CLI child prints
`process.env.PATH` and the result of `locate("python3")` and of a tool
installed under `~/.local/bin` or a version manager.

## What the human can run or see

"R9. PATH from a desktop launch" in research.md: per OS tried, the PATH,
which tools were found, and which were missed.

## Verification

- Each OS row is labelled measured or not available; a missing OS is
  declared, not assumed.
- Decide and record: the `cantCheck` wording when PATH matches a desktop
  default (for example "The app can't see your shell's PATH; check this in
  a terminal"), as a words.md row added before 07b.

## Delegated decisions

Which tools to probe; the debug hook's shape (thrown away).

## Must stay green

Nothing merges except research.md and the words.md row.

## Feedback that would change it

If the desktop PATH misses common tools on every OS, 07b shows needs from
a desktop launch as `cantCheck` with that wording rather than `notFound`.
