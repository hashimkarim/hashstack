# 06 Permissions: scopes and managers

**Unlocks:** one computer can look after the others in your group.

**Contract**
- Each paired computer holds a grant from `{receive, send, manage}` (D11). The
  first computer, the hub, holds all three.
- `manage` lets a computer change another computer's follows and directions,
  send it changes, and pair or remove computers. A managed computer still
  previews those changes unless it chose applying by itself.
- `hashstack sync grant <device> --may ...`: lowering applies at once.
  Raising prints a new code that must be joined from that computer.
- Every manage action is recorded on the hub with who, what and when, and
  `hashstack sync log` shows it.

**Tests:** each action without its scope is refused by the hub (not only
hidden in the app); a raise without the new code fails; lowering takes
effect on the next call; the log has every manage action.

**Delegated:** how the log is stored and how long it's kept.
