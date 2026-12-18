# Live sync: running sessions learn that skills changed

When you change your setup (enable, disable, remove or restore a skill,
change a category or profile, refresh rules), every running coding-agent
session finds out on its next model turn, even mid-turn, the way a steer
works in chat. hashstack does this with a short "skills changed, re-check
them" note that each agent's own hook system puts into the conversation.
`hashstack hook install` adds it to every agent it finds; nothing is
added until you run it.

## Pieces

- **The revision stamp: `~/.config/hashstack/live.json`.** It is written after
  every command that took the writer lock or may have changed rule text
  (rules setup and refresh, `deploy add`'s pointer line, `update`'s pull),
  dry runs excepted. The file is written only when its content changed.
  `src/live.ts` owns it: `snapshotOf` is a pure function of the stack read
  (`readState(...).rows()`, the disabled store, the skill backups) and the
  rule files' text. `stampLive` is the one writer, called once at the end of
  `main()` in `src/cli.ts`, never from a single command. It is a hash of what
  is on disk, so a command that stopped halfway still stamps what it left.
- **The hook: `hashstack hook <claude|codex|gemini|agy>`**, run by the agent.
  The registered command runs `src/hashstack-hook.ts` (`dist/hashstack-hook.js`)
  directly, never the whole CLI. It uses only Node's standard library and
  imports nothing else from hashstack, so it starts fast.
- **The installer: `hashstack hook install` / `hashstack hook uninstall`**
  (`src/hook-install.ts`), panel actions `hook-install` / `hook-uninstall`
  with a `--dry-run --json` preview like every write.

## `live.json`

```ts
type Live = {
  version: 1;
  revision: string;          // sha256 (first 16 hex) of the rest, so it changes exactly when the content does
  skills: { name: string; path: string; agents: AgentName[]; project?: string }[];  // enabled rows; path is the SKILL.md; agents from row.readers
  off: { name: string; origin: string }[];   // disabled by hashstack, or removed and kept as a backup
  rules: { hash: string; files: string[] }; // the core, personal rules and each agent's rule file that exist
};
```

The read never asks `claude plugin list`, whichever command stamps, so the
same disk always gives the same revision. The cost: skills inside Claude
plugins aren't in `skills`, so switching a plugin, or one of its skills, is
not announced. Claude's own `/reload-plugins` covers those.

## The hook

Input is the agent's stdin JSON. The session key is `session_id` (Claude,
Codex, Gemini) or `conversationId` (Antigravity), plus Claude's `agent_id`
when a subagent fires the hook. A subagent then gets its own note, and the
main thread still gets one.

1. No `live.json`, or a session key it can't read: print nothing.
2. First call for a session: record what it sees and print nothing. A new
   session has already loaded the current skills.
3. Same revision as recorded: print nothing (zero tokens).
4. Revision changed: compare the skills this agent reads (`agents` holds it;
   a project skill counts only when the folder the session started in, its
   first `cwd`, is inside its project; an agent's `cwd` moves with `cd`) and the rules
   hash with what the session last saw. Nothing relevant changed: record the
   revision and print nothing. Otherwise print one note in the agent's native
   add-context JSON and record it.

Per-session state lives in `~/.config/hashstack/hook-seen/<sha256 of the
session key>.json`, holding the revision, the skills seen, and the rules
hash. Parallel tool calls fire the hook at the same time, so a changed
revision is compared and recorded under `<key>.lock`, taken with an
exclusive create. A call that finds the lock held prints nothing, since the
holder says the change; a lock older than 10 seconds was left by a call that
died and is taken over. A new session prunes entries older than 30 days. Any error
prints nothing, writes nothing to stderr, and exits 0: the hook never fails
the agent's turn.

The note lists only what changed for that agent. "Now on" gives each name
with its SKILL.md path, up to 40 skills; any beyond that are counted. "Now
off" gives the names. Then: "Re-read a skill's SKILL.md before using it;
ignore any skill listed earlier that is now off. You don't need a restart."
A rules change adds: "Your hashstack rules changed too: re-read <files>." It
asks for neither a restart nor an early call of a new skill: other agent
tools found that a note worded otherwise makes agents do both.

## Harnesses (verified 2026-12-18)

| Agent | File | Events | Output | Silent |
|---|---|---|---|---|
| Claude Code | `~/.claude/settings.json` | `UserPromptSubmit`, `PostToolUse` (matcher `*`) | `{"hookSpecificOutput":{"hookEventName":<event>,"additionalContext":…}}` | nothing |
| Codex CLI | `~/.codex/hooks.json` | `UserPromptSubmit`, `PostToolUse` (matcher `*`) | same shape | nothing |
| Gemini CLI | `~/.gemini/settings.json` | `BeforeAgent`, `AfterTool` (matcher `*`, timeout in ms) | `{"hookSpecificOutput":{"hookEventName":<event>,"additionalContext":…}}` | nothing |
| Antigravity (`agy`) | `~/.gemini/config/hooks.json`, under the hook name `hashstack-live-sync` | `PreInvocation` (before every model call) | `{"injectSteps":[{"systemMessage":{"systemMessage":…}}]}` | `{}` |

Sources: code.claude.com/docs/en/hooks; learn.chatgpt.com/docs/hooks (Codex);
geminicli.com/docs/hooks/reference; the "Lifecycle Hooks (`hooks.json`)" doc
embedded in `agy` 1.6.0 (antigravity.google/docs/hooks).

- **Claude Code** hot-loads `~/.claude/skills` itself. Its `reloadSkills`
  flag is documented only for `SessionStart`, so the mid-session events
  don't send it.
- **Codex** asks you to trust each new hook in `/hooks`. Trust is tied to
  the hook's text, so the registered command never varies between installs.
  `PostToolUse` ignores plain stdout, so the output is always JSON.
- **Gemini** parses stderr when stdout is empty, so the hook never writes
  to stderr. Plain stdout isn't context there either.
- **Antigravity**'s `PostToolUse` can't add context, so only
  `PreInvocation` is used. It fires before every model call, which gives
  mid-turn delivery. Its output is parsed strictly, so the silent answer is
  the documented empty object `{}`. Empty stdout is undocumented.

## Install and uninstall

- `hook install` covers only the agents it finds: the program on PATH, or the
  agent's own folder (`~/.claude`, `~/.codex`, `~/.gemini/settings.json`,
  `~/.gemini/antigravity-cli`). It never creates `~/.codex` for an agent
  that isn't there.
- Each file it changes is copied first to
  `~/.config/hashstack/hook-backups/<stamp>/<path from HOME>`. That folder is
  separate from `backups/`, whose entries are rule-file backups that
  `restore` can put back.
- It appends only hashstack's own entries: a group whose command runs
  `hashstack-hook.`. Other keys, hooks and their order are never touched,
  and a missing file is created. A second run changes nothing; an entry of
  its own with a different command is updated in place.
- A file is written in its own indentation, with or without a final
  newline as it had. A file that isn't JSON, or wouldn't re-serialise to the
  same bytes, is refused and left alone. That is what lets `hook uninstall`
  remove exactly its own entries and give back the rest byte for byte. It
  drops a group, event list or `hooks` object only when removing its own
  entries emptied it.
- The command is `"<node>" "<…/hashstack-hook.js>" <agent> 2>/dev/null || true`.
  `<node>` is the first `node` on PATH (a stable link such as Homebrew's),
  falling back to this Node. The redirect keeps a missing file from failing
  the turn. Run `hook install` again after moving hashstack or Node. A run
  that finds a different `node` first on PATH rewrites the commands, and
  Codex then asks for trust again.
- It writes `live.json` too, so sessions have a baseline.
- After installing, it prints Codex's trust note: open `/hooks` in Codex and
  trust the new hooks.

## Decisions

- **The one exception to "never write `~/.claude/settings.json`".** The user
  approved it for `hook install` and `hook uninstall` only: "can we just have
  it run hook install? otherwise appending is allowed". Restore still never
  writes it, and `BACKED_UP` is unchanged.
- **The stamp happens at the end of `main()`, not per command.** Every write
  that changes skills, config or profiles takes the writer lock; the only
  writes outside it are to rule text. So "took the lock, or may have changed
  rule text, and wasn't a dry run" is the one test. Read-only
  commands stay read-only.
- **The stamp runs even when a command failed.** The revision hashes the
  disk, so a half-done change is still announced. The brief said "after it
  succeeds"; stamping what is actually there is the accurate version of that.
- **The note is a delta, filtered per agent.** A full list overflows Claude's
  10,000-character and Codex's ~2,500-token caps, and an agent doesn't need
  skills it can't read.
- **The note's words live in `src/hashstack-hook.ts`**, not in `src/words.ts`.
  The hook imports nothing from hashstack, so it stays fast; the panel never
  shows these words.
