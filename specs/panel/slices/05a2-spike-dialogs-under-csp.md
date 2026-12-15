# 05a2: Spike: dialogs, sheet and palette under the CSP

Split from the canonical 05a. Depends on 02. Parallel early. Unblocks W1a,
W3, W5.

## Contract unlocked

Which component route the new shell uses for Dialog, Sheet and a command
palette with `style-src 'self'` (never relaxed) and no inline styles.

## API seam

Throwaway branch of `web/`: a fixture page that mounts shadcn Dialog,
Sheet, RadioGroup, Switch and a command palette (the shadcn Command
component, which wraps cmdk) and is served by `src/ui.ts` with its real
CSP header.

## What the human can run or see

The fixture page in a browser with the console open: each component opens,
traps focus, closes with Escape, and logs no CSP violation. Shots of each
open state under `specs/panel/assets/spike-05a2/`.

## Verification

- No `Refused to apply inline style` (or any CSP) error in the console for
  each component, in Chromium and in the Tauri webview (WebKitGTK on
  Linux).
- Keyboard: Tab cycles inside the dialog; Ctrl K opens the palette; arrow
  keys move; Enter picks.
- Record the result in research.md as "R8. Components under the CSP".
- Visual: no compare (no target for a spike); run the screenshot-critique
  skill on the open-state shots as the last check, asking only whether
  each component rendered fully.

## Delegated decisions

Which palette library is tried first, as long as the fallback (shadcn
Dialog plus a plain listbox) is tried if it fails.

## Must stay green

Nothing merges from the spike except research.md and the shots. The CSP
test in `tests/ui.test.ts` ("the page loads nothing from the network but
logo images") is the arbiter.

## Feedback that would change it

A failing palette library: W5 uses the fallback. A failing Dialog or Sheet
is a blocker for W1a: stop and reslice.
