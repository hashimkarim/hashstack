# 07 Managing other people's computers, opt-in

**Unlocks:** managing a friend's or a teammate's computer, with their consent.

**Contract (D12)**
- Every computer has an owner name, set on it. A computer belongs to
  someone else when its owner differs from the hub's.
- A manage grant over such a computer exists only after its owner runs
  `sync join <code>` there and confirms at that computer a prompt that names
  the manager and lists what they may do. It can't be confirmed remotely or
  with `--yes` from a script.
- That computer shows "Managed by <name>" on its Sync page and in
  `hashstack sync`, with the list of changes the manager sent.
- `hashstack sync leave` on that computer works offline. It drops the grant
  locally at once and tells the hub when it can.
- A manager can never turn on applying by itself on someone else's computer.

**Verification:** tests for each rule above, the shots and critique as in
slice 05, and the human checkpoint (non-blocking).

**Feedback that changes it:** the user wanting real accounts here, which is
the relay add-on's job, not this spec's.
