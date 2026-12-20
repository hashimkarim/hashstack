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
3. **`tests/rust-parity.test.ts`** runs each command with both programs from
   copies of one HOME, and compares stdout, stderr, the exit code and every
   file left behind. It also generates random homes, with odd files in them.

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

## Not decided here (a person's call)

What npm installs, what the desktop apps bundle, what existing hooks point at,
releases, and removing `src/`.

## Checklist

- [ ] Harness: green on TypeScript, red on a stub
- [ ] Core: JSON, paths, files, programs, words
- [ ] Read commands
- [ ] Commands that write
- [ ] Network, hook, panel server
- [ ] Parity and random homes
- [ ] CI, README
