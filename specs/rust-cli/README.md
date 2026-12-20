# The command line in Rust

`hashstack` as one Rust program, with no Node needed to run hashstack itself.
It prints, asks, writes and refuses exactly what the TypeScript command line
does. TypeScript (`src/`) stays the default and the reference until a person
decides to switch; nothing is deleted before that.

## How sameness is proved

1. **The existing tests run against either program.** Every test starts the
   command line through `CLI` in `tests/helpers.ts`. With
   `HASHSTACK_TEST_BIN=<binary>` that constant is `tests/rust-cli.mjs`, which
   becomes the binary. No assertion changes.
2. **The goldens** (`tests/fixtures/panel`) are compared byte for byte.
3. **`tests/rust-parity.test.ts`** runs both programs side by side: 25 random
   commands a round, from copies of one HOME at one path. After every command
   it compares stdout, stderr, the exit code, the calls made to other
   programs, and every file, link and mode left behind. A round starts from a
   panel scenario or from a random HOME with odd files in it.
   `HASHSTACK_PARITY_ROUNDS` and `HASHSTACK_PARITY_SEED` run more of them.

`HASHSTACK_TEST_BIN="$PWD/rust/target/debug/hashstack" node --test "tests/*.test.ts"`
runs all three. A few test files call TypeScript functions directly (actions,
describe, needs, plan, selection, upstream, fetch); with a binary they still test
TypeScript, and Rust's side of them is covered only through commands.

A difference is a bug in the port unless it is listed below.

## Intended differences

- **Where the shipped files are.** `core/`, `stack/` and the panel's page are
  built into the binary. `HASHSTACK_ROOT`, or a checkout or package folder
  above the binary, is used instead when there is one; a folder with `.git`
  is a clone, as before.
- **Which Node runs `npx`.** The binary isn't beside a Node, so it uses
  `HASHSTACK_NODE`, else a Node 22.20 or newer from PATH, else from the login
  shell's PATH (`desktop/common/node.rs`). With none it says so.
- **The hook command** is the binary itself,
  `"<hashstack>" hashstack-hook.<agent>`. It holds the same mark, so either
  program updates or removes the other's entries.
- **An unexpected error** prints its message, not a JavaScript stack trace.
  The exit code and what was written are the same; the words of a system or
  JSON error can differ.
- **The panel's page** always comes from the binary, so page and server are
  one version.

- **At a question in a terminal**, Ctrl-C stops the command at once. Node takes
  it as "no" and carries on. The line is the terminal's own, without Node's
  cursor codes around the question.

Left as they are, because nobody is likely to meet them: a manifest source of
an unknown kind gives fewer follow-up messages, a broken link in the profiles
folder is skipped where TypeScript stops, and a skill or deploy target named
after a JavaScript built-in (`constructor`) is an ordinary name, where
TypeScript mistakes it for one it knows (`"tracked": {}` in `skills --json`).

## Not decided here (a person's call)

What npm installs, what the desktop apps bundle, what existing hooks point at,
releases, and removing `src/`.

## Checklist

- [x] Harness: green on TypeScript, red on a stub
- [x] Core: JSON, paths, files, programs, words
- [x] Read commands
- [x] Commands that write
- [x] Network, hook, panel server
- [x] Parity and random homes
- [ ] CI: the `rust-cli` job is written and hasn't run yet
- [ ] macOS and Windows: never built or run there
