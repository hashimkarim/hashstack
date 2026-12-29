# Runners: self-hosted GitHub Actions runners, one command per repository

GitHub gives a personal account no account-wide runners: each repository
needs its own. `hashstack runners` sets one up on a machine you already
listed with `hashstack deploy`, stops it when it hasn't been used for a week,
and starts it again when a job is waiting.

## Next Agent Prompt

You are building this on the `runners` branch, in its own worktree. Nothing
is pushed until the user has seen it work. Keep it apart from `device-sync`.
Update this section before you end a pass.

- [x] 1. Windows scripts, proven by hand on a real machine
- [x] 2. `runners list`
- [x] 3. `runners add` and `runners remove`
- [x] 4. Sleep and wake: `runners tick` and its timer
- [ ] 5. The skill (written: `skills/windows-runners/`; it can be offered only
      once this is on GitHub, since the manifest pins a commit), and the line in
      the personal rules
- [x] 6. The Rust twin
- [x] 7. README

## Commands

- `runners list [--json] [--all]`: asks GitHub, for each repository known
  here, which runners it has: machine, labels, online, busy, asleep.
  Runners hashstack didn't add are shown and marked, never changed. `--all`
  looks through every repository you own, and remembers the ones with
  runners. If GitHub can't be asked, it says so; it never shows a guess.
- `runners add <owner/repo> --on <machine> [--label L]... [--keep-on]`
- `runners remove <owner/repo> --on <machine>`
- `runners sleep|wake <owner/repo> --on <machine>`: now, by hand.
- `runners keep-on <owner/repo> --on <machine> <on|off>`
- `runners tick`: what the timer runs.

Every write has `--dry-run`, which asks GitHub for no token and changes
nothing on the machine.

## Decisions

- **R1. Machines come from deploy profiles.** One of kind `windows-runner`,
  with its host, user, port and `SSH_KEY` reference. There is no second list.
  Windows first; Linux runners are listed, not managed.
- **R2. What is stored:** `~/.config/hashstack/runners/runners.json`, mode
  600: repository, machine, runner name, labels, default branch, keep-on, and
  `asleep` (hashstack stopped it, not whether it is online). Never a token,
  never an online state.
- **R3. Private repositories only.** `add` refuses a public one: a stranger's
  pull request could run code on the machine. `tick` never wakes or registers
  one that has since become public; it stops it and says so.
- **R4. What may run:** a hook before the first step allows this repository
  only, the events `push`, `workflow_dispatch` and `schedule`, and only the
  default branch or a `v*` tag. Anything else fails the job.
- **R5. Someone else's repository** (an organization's too) needs an answer
  typed at the terminal. `--yes` doesn't give it, so an agent can't.
- **R6. One job at a time on a machine.** GitHub's runner starts one
  `Runner.Worker` process per job. The same hook waits while an older one is
  running. Nothing is written, so nothing can be left locked. Runners
  hashstack didn't add don't wait, but hashstack's wait for them. The wait
  counts towards the job's `timeout-minutes` (measured), so a job with a
  short one can be cancelled by it.
- **R7. Asleep** means its processes are stopped and its sign-in task is
  disabled, so a restart doesn't start it. Files and registration stay.
- **R8. Idle** is 7 days since the machine's newest worker log for it, or
  since it was added or woken, whichever is later. Never while it is busy.
- **R9. Waking:** every 2 minutes, for runners asleep only, `tick` looks for
  a queued job that R4 allows and whose labels this runner has. It wakes one
  runner for it. GitHub offers a waiting job again about 2 minutes after its
  runner is back (measured), so a cold wake takes up to about 5 minutes.
- **R10. Registering again** happens when GitHub's list doesn't have the
  runner, not after a number of days. GitHub drops one that hasn't connected
  for more than 14 days, and fails a job queued for more than 24 hours.
- **R11. The registration token** is sent in a file that the machine reads
  and deletes, then reaches the runner through its environment. It is in no
  command line, output or log.
- **R12. The timer** is a systemd user timer here, written by the first
  `add` and taken out by the last `remove`. No waking while this computer is
  off. Other systems: `sleep` and `wake` by hand until there is a timer.
  Its files go where systemd says it looks: an app can give its children
  another `XDG_CONFIG_HOME`.
- **R14. Connecting:** by the profile's own name when your ssh config has it
  for the same host and user, else by the profile's address and key. The
  machine's host key is always checked.
- **R13. Matching on the machine is by exact folder**, never by a prefix:
  `C:\actions-runner` is also the start of `C:\actions-runner-two`.

## On the machine

`C:\hashstack-runners\<repo>` is the runner, `hooks\<repo>.ps1` its hook
(outside the runner's folder, as GitHub asks), `cache\` the download, checked
against the SHA-256 GitHub gives. The task `hashstack-runner-<repo>` starts
it hidden at sign-in, on battery too.

`stack/runners/runner.ps1` does everything there, from one JSON request file.
It is copied over and run with `-File`, and deleted after: the SSH shell may
be Windows PowerShell 5.1, where quoting inline breaks.

## Proven by hand

On a real Windows 11 laptop, with a private repository, 2026-12-29: install
to online in 12 seconds; no token in output, logs or files left behind; sleep
and wake with a job waiting; a registration deleted on GitHub, registered
again and the waiting job run; a job that waited 91 seconds for another
`Runner.Worker` process; a job from another branch refused before its steps. The timer woke an idle runner for a queued job by
itself: queued 23:01:45, finished 23:04:49.
