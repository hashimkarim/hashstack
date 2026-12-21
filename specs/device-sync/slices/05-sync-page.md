# 05 The Sync page in the web panel and the native app

**Unlocks:** sync without the command line.

**Shows:** this computer and the hub (reachable or not, over which network);
the computers in the group with their last contact; what this computer
follows, as a switch per item with a direction; pending changes with the
preview and Apply; clashes side by side, with "Keep this one" on each side;
"Add a computer" (shows the code); "Remove".

**Seam:** both apps call the CLI's `--json` output, as every other page does
(no new route in the app itself).

**Verification:** UI tests in both apps, then shots at 1400 dark and light
(plus 400 dark for the web), compare-screenshots against the page before
this slice, and an unprimed screenshot-critique as the last check.

**Human checkpoint (non-blocking):** open the shots for the user, wait about
5 minutes, then decide on the evidence, record it here and continue.

**Delegated:** where Sync sits in the rail, and the layout within the page's
existing components.
