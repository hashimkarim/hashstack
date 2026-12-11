<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/header-dark.svg">
    <img src="assets/header-light.svg" width="100%" alt="hashstack — curated agent stack: tiny core, opt-in bundles, install never fork">
  </picture>
</p>

<p>
  <a href="LICENSE"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/badges/license-dark.svg"><img alt="license: MIT" src="assets/badges/license-light.svg"></picture></a>
  <a href="package.json"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/badges/node-dark.svg"><img alt="node: >=23" src="assets/badges/node-light.svg"></picture></a>
  <a href="package.json"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/badges/deps-dark.svg"><img alt="dependencies: 0" src="assets/badges/deps-light.svg"></picture></a>
  <a href="bundles/bundles.json"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/badges/bundles-dark.svg"><img alt="bundles: 6" src="assets/badges/bundles-light.svg"></picture></a>
</p>

<sub>Banner and badges are generated — edit `BADGES` in [scripts/badges.ts](scripts/badges.ts) and rerun when a fact changes.</sub>

A curated starting point for working with AI coding agents (Claude Code,
Codex, Gemini CLI) — one short rulebook that loads everywhere, plus opt-in
skill bundles for what you actually do. Keep it as-is, or customize it in an
overlay that updates never touch.

## Why

Installing every popular skill collection buries your agent in noise: every
skill's description loads into every session. hashstack takes the opposite
bet:

1. **Tiny always-on core.** [core/AGENTS.md](core/AGENTS.md) (~80 lines):
   proof-of-done discipline, surgical changes, when to ask vs proceed.
   That's the only thing every session pays for. The core is owned by
   [hstack-core](https://github.com/hashimkarim/hstack-core) and pinned
   here as a snapshot.
2. **Opt-in bundles.** Coding workflow, hardware/PCB, academic writing,
   frontend design, web scraping. Enable only what you use;
   `hashstack status` shows the token cost of what's enabled.
3. **Install, never fork.** Third-party suites are installed from their
   upstream repos, with credit; the skills lockfile tracks what you got,
   and exact version pins are on the roadmap (`ref` field, reserved).
   Their updates keep flowing; nothing is vendored here.
4. **Your overlay survives updates.** Personal rules and overrides live in
   `~/.config/hashstack/overlay/`, never inside this repo.

## Install

Requires Node.js 23+ (the CLI is TypeScript, run natively — no build) and
at least one agent (e.g. [Claude Code](https://claude.com/claude-code)).

```sh
git clone https://github.com/hashimkarim/hashstack
cd hashstack && node src/cli.ts init
```

(Once published to npm: `npx hashstack init`.)

`init` detects your agents, wires the core rules in (with your confirmation),
asks what you work on, and enables matching bundles. Nothing installs without
a yes.

## Commands

| Command | Does |
|---|---|
| `init` | Detect agents, wire core rules, interview, enable bundles |
| `status` | Agents, enabled bundles, and your context bill |
| `enable` / `disable <bundle>` | Noise control; disable tells you how to remove the skills too |
| `doctor` | Read-only health check |
| `update` | Pull curated updates, refresh rule blocks; overlay untouched |
| `secrets` | Where secrets go (hint: not in an AI chat) |

## Bundles & credits

All third-party content is installed from its upstream — see
[bundles/bundles.json](bundles/bundles.json):

| Bundle | Source | License |
|---|---|---|
| coding | [dzhng/skills](https://github.com/dzhng/skills) | MIT |
| hardware | [aklofas/kicad-happy](https://github.com/aklofas/kicad-happy), [wokwi/skills](https://github.com/wokwi/skills), [embedded-debugger-mcp](https://github.com/Adancurusul/embedded-debugger-mcp) | MIT |
| academic | [thesis-skills](https://github.com/hashimkarim/thesis-skills) | MIT |
| design | [frontend-design](https://github.com/anthropics/claude-plugins-official), [unslop](https://github.com/heydamir/unslop) | MIT / CC BY 4.0 |
| web-data | [Scrapling](https://github.com/D4Vinci/Scrapling) | BSD-3 |
| deploy | coming soon | |

The always-on core rules live in their own repo,
[hstack-core](https://github.com/hashimkarim/hstack-core), which carries
the full credits (pstack, gstack, mattpocock/skills, Karpathy's
guidelines) and tracks those upstreams so new ideas get re-distilled,
never pasted. hashstack ships a pinned snapshot of it:
[core/CORE_LOCK.json](core/CORE_LOCK.json) records the exact commit, and
`node scripts/sync-core.ts` pulls a newer one when hstack-core moves.
The credits are also embedded in [core/AGENTS.md](core/AGENTS.md) itself,
so they travel with the file wherever it's copied or installed.

## License

MIT. Bundled *pointers* only — each installed suite keeps its own license.
