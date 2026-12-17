# W1a: The new shell (navigation, routes, theme), and the e2e rewrite

Split from the canonical W1: the shell is one visual variable (layout and
navigation), Home is another (W1b). Depends on 02 and 05a2. Unblocks every
other W slice.

## Contract unlocked

The panel's frame from mockup C2: a left rail, a top bar with search (W5
fills it) and "Unsaved changes" (W3 fills it), page routes in the URL
fragment, light and dark. The rail is mockup C2's, verbatim, in four
groups:

1. Home; Agents and rules.
2. "Categories": one item per category, in manifest order.
3. "On this computer": All skills; Claude plugins; Connected apps;
   Profiles and backups; Deploy targets.
4. "Upkeep": Updates; Health check; Setup.

Health check is its own page (W6e builds it beside Updates). Labels come
from `src/words.ts`.

## API seam

- `web/src/App.tsx`: routes and the rail; the old tabs
  (`web/src/components/stack.tsx`, `explorer.tsx`, `panels.tsx`,
  `sidebar.tsx`, `overlays.tsx`, `setup.tsx`, `deploy.tsx`,
  `upstream.tsx`, `compare.tsx`) are deleted here, so no orphan lingers;
  later slices read them from git history when porting behaviour. Until a page
  lands, its route shows an empty page with its title: no old component
  is mounted in the new shell (no transitional mix). Because pages are
  missing until W6e, the web lane (W1a to W6e) is built on one branch and
  lands on `main` together; slices commit on that branch.
- `web/src/lib/panel.tsx`: one data hook per contract (`useStatus`,
  `useHealth` later), typed from `src/contract.ts`; labels from
  `src/words.ts`.
- `web/src/lib/unsaved.ts` (new, the client's one unsaved-changes store):
  holds `Intent`s typed from `src/contract.ts`, never computes effects;
  the top bar shows its count. W2, W4a to W4c and W6d add to it; W3
  renders and applies it.
- `web/src/components/confirm-steps.tsx` (new, the one owner of
  confirms): renders any `Steps` numbered, with warnings, `kept`,
  `excluded` and destructive marking. Every immediate action and the
  drawer use it.
- **Where client behaviour is tested:** `web/` has no test runner, and
  `tests/ui.test.ts` sees only the server. Assertions about what the page
  sends (one source intent for Enable all, a disk intent from All skills,
  …) go in `desktop/tauri/test/e2e.ts`, which drives the real page; a
  small helper there reads the server's request log. The log is a named
  test seam in `src/ui.ts` (D41): with `HASHSTACK_UI_REQUEST_LOG=<file>`
  set (the e2e points it under the temp HOME), each `/api/preview` and
  `/api/action` body is appended to that file; unset, nothing is logged.
  No web test framework is added.
- `desktop/tauri/test/e2e.ts`: rewritten for the new ids (rail links
  `#nav-<page>`, setup ids kept if W6d keeps them). It keeps proving: the
  window starts, the setup flow can be skipped, one change applies through
  the CLI, a skill's text is shown as text. Steps that need later pages
  are added by those slices.

## What the human can run or see

`node tests/panel-fixture.ts populated --serve`: the new rail and empty
pages, in both themes and at 400 px (rail collapses to a menu).

## Verification

- `cd web && npm run build` and the panel freshness check.
- `tests/ui.test.ts` CSP and token tests unchanged and green.
- New: `tests/ui.test.ts` "the request log is written only when
  HASHSTACK_UI_REQUEST_LOG is set".
- Tauri e2e: "the rail lists mockup C2's groups and items in order".
- Tauri: `cargo test --locked` and `xvfb-run -a node test/e2e.ts` green
  with the rewritten script.

## Visual gates (in this order; screenshot-critique is last)

1. Shots: rail and an empty page at 1400 dark, 1400 light, 400 dark →
   `specs/panel/assets/shots/W1a/`.
2. Run the compare-screenshots skill: candidate vs
   `assets/target/home-*` (mockup C2). **Slice variable:** the frame:
   rail width, rail groups, items and order (verbatim from C2), top bar
   placement, page margins, type scale. **Crop/mask:** the rail and the top bar; mask the page body.
   **Out of scope:** everything in the page body (W1b onward).
   **Permitted differences:** D20 to D23 cuts; real data.
3. Run the screenshot-critique skill, unprimed, on the candidate shots as
   the last check. Fix defects within the variable and repeat from 1.

## Delegated decisions

Router implementation (hash routes, no new dependency if avoidable);
component file split.

## Must stay green

All standing gates; zero runtime dependencies for the CLI (web deps live
in `web/` only).

## Feedback that would change it

The human may reorder the rail; that is a W1a-only change.
