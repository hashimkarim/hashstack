---
name: windows-runners
description: Give a private GitHub repository a self-hosted Windows runner with `hashstack runners`, and pick the right runs-on. Use when a workflow needs a Windows build or test on the user's own machines, when a job sits queued with no runner, or when asked which runners exist, to add, remove, wake or keep one on.
---

# Windows runners

GitHub ties a self-hosted runner to one repository. `hashstack runners` sets
one up on a Windows machine the user listed as a deploy target of kind
`windows-runner`, stops it after 7 days without a job, and wakes it when a
job waits.

1. **Look first:** `hashstack runners list`. It asks GitHub now. If the
   repository already has a runner that fits, use its labels as `runs-on`.
2. **Pick a machine:** read `~/.config/hashstack/deploy/DEPLOY.md` for what
   each has installed.
3. **Add one:** `hashstack runners add <owner/repo> --on <machine> --yes`,
   then set `runs-on: windows-ci` (or the `--label` you gave).

## Rules

- For the user's own private repositories you may add a runner without
  asking. Say that you did.
- Ask before `remove`, and before touching a runner hashstack didn't add.
- An organization's or someone else's repository needs the user's own answer
  in a terminal: give them the command, don't look for a way around it.
- Never for a public repository. The command refuses, and so should you.

## Writing the workflow

- Only `push`, `workflow_dispatch` and `schedule` on the default branch or a
  `v*` tag run there. Pull requests and other branches fail at once: give
  those a GitHub-hosted runner.
- One job at a time runs on a machine, and waiting for another counts towards
  `timeout-minutes`. Leave room for that: don't set it close to the build's
  own time.
- The machine isn't wiped between jobs. Don't leave secrets or global
  settings behind.

## When a job stays queued

A sleeping runner takes up to about 5 minutes to pick up its job, and only
while the computer that ran `add` is on. After that, check that `runs-on`
matches the labels in `runners list`, then try
`hashstack runners wake <owner/repo> --on <machine>`. GitHub fails a job that
waited 24 hours.
