# 06 Permissions: scopes and managers

**Unlocks:** one computer can look after the others in your group.

**Contract**
- Each paired computer holds a grant from `{receive, send, manage}` (D11). A computer always holds all three over itself.
- `manage` lets a computer change another computer's follows and directions,
  send it changes, and pair or remove computers. A managed computer still
  previews those changes unless it chose applying by itself.
- `hashstack sync grant <device> --may ...`: lowering applies at once.
- `hashstack sync ask <device> --may ...` asks for more. The request waits
  on that computer, and on those that manage it, until one of them runs
  `sync approve` or `sync refuse` (D12). It lapses after a day.
- A manager can approve no more than it holds itself (D12a). An approval
  names who asked, who approved and what for.
- Every manage action is recorded on the computer it changed with who, what and when, and
  `hashstack sync log` shows it.

**Tests:** each action without its scope is refused by the computer that gets the request (not only
hidden in the app); a request nobody approved changes nothing; a computer
can't approve its own request; a manager can't approve more than it holds; lowering takes
effect on the next call; the log has every manage action.

**Delegated:** how the log is stored and how long it's kept.
