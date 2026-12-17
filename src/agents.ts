// Coding agents: the catalog the setup wizard knows about, which agents are
// on this computer, and whether their rules are set up. Featured agents carry
// the vendor's official one-line installer and a sign-in check; the rest are
// detection plus a link to their own install guide.
//
// A catalog entry's `rules` names the rule file hashstack sets up for the
// agent (a key of RULE_FILES), or null where hashstack doesn't set one up yet.
// Labels come from src/words.ts, which has one per id here.

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { RulesState } from "./contract.ts";
import { WORDS, type AgentName } from "./words.ts";

/** The rule file hashstack sets up for each agent that has one, relative to HOME: the one rule-path table (profiles and backups read it too). */
export const RULE_FILES = { claude: ".claude/CLAUDE.md", codex: ".codex/AGENTS.md", gemini: ".gemini/GEMINI.md" } as const;
export type RuleAgent = keyof typeof RULE_FILES;

/**
 * The agents whose rules hashstack looks after, each a catalog id: the folder
 * in HOME that says it is installed, its program, and its rule file (null:
 * it reads rules per project).
 */
export const AGENTS = {
  claude: { dir: ".claude", bin: "claude", rules: RULE_FILES.claude },
  codex: { dir: ".codex", bin: "codex", rules: RULE_FILES.codex },
  gemini: { dir: ".gemini", bin: "gemini", rules: RULE_FILES.gemini },
  cursor: { dir: ".cursor", bin: "cursor-agent", rules: null },
} as const satisfies Partial<Record<AgentName, { dir: string; bin: string; rules: string | null }>>;
export type RulesAgent = keyof typeof AGENTS;

/** Where the rules come from: HOME, this hashstack's root, and the core file agents import. */
export type RulePaths = { home: string; root: string; core: string };

/** The block hashstack writes into the rule files of agents that can't import. */
export const MARK_BEGIN = "<!-- hashstack:begin -->";
export const MARK_END = "<!-- hashstack:end -->";

// A Claude Code import line. In imports a backslash escapes a space, so
// Windows paths are written with forward slashes and spaces are escaped.
export const importOf = (path: string) => "@" + path.replaceAll("\\", "/").replaceAll(" ", "\\ ");

/** The hashstack checkout whose core these rules import, when this copy (at `root`) isn't it. */
export function checkoutSetUpIn(rules: string, root: string): string | null {
  for (const m of rules.matchAll(/^@(.+)\/core\/AGENTS\.md$/gm)) {
    const other = m[1].replaceAll("\\ ", " ");
    if (importOf(other) !== importOf(root) && existsSync(join(other, ".git")) && existsSync(join(other, "src", "cli.ts"))) return resolve(other);
  }
  return null;
}

/** Whether an agent's rules are set up: they import the core, hold the block, or import another checkout's core (that checkout owns them). */
export function rulesState(name: RulesAgent, p: RulePaths): RulesState {
  const rel = AGENTS[name].rules;
  if (!rel) return "projectLevel";
  const f = join(p.home, rel);
  if (!existsSync(f)) return "missing";
  const t = readFileSync(f, "utf8");
  return t.includes(importOf(p.core)) || t.includes(MARK_BEGIN) || checkoutSetUpIn(t, p.root) ? "setUp" : "notSetUp";
}

/** The program's path on PATH, or null. */
export function locate(bin: string): string | null {
  const r = spawnSync(process.platform === "win32" ? "where" : "which", [bin], { encoding: "utf8" });
  if (r.status !== 0) return null;
  const hits = r.stdout.split(/\r?\n/).filter(Boolean);
  // `where` also lists npm's extensionless sh script, which Windows can't run.
  return (process.platform === "win32" ? hits.find((h) => /\.(exe|cmd|bat)$/i.test(h)) : hits[0]) ?? null;
}

/** An agent's binary: on PATH, or where its official installer puts it (a fresh install isn't on this process's PATH yet). */
export const locateAgent = (spec: AgentSpec, find = locate): string | null =>
  find(spec.bin) ?? (process.platform === "win32" ? spec.paths?.windows : spec.paths?.unix)?.find((p) => existsSync(p)) ?? null;

/** The catalog for this HOME and environment. */
export const catalogFor = (home: string, env: NodeJS.ProcessEnv) => catalog(home, env.LOCALAPPDATA ?? join(home, "AppData", "Local"));

/**
 * Which of AGENTS are on this computer: its folder in HOME, its program on
 * PATH, or a catalog agent that shares its rules installed. `find` is the
 * PATH lookup (tests pass their own).
 */
export function detectAgents(home: string, env: NodeJS.ProcessEnv, find = locate): Record<RulesAgent, boolean> {
  const all = Object.values(catalogFor(home, env));
  const found = (name: RulesAgent) => existsSync(join(home, AGENTS[name].dir)) || find(AGENTS[name].bin) !== null || all.some((s) => s.rules === name && locateAgent(s, find) !== null);
  return Object.fromEntries((Object.keys(AGENTS) as RulesAgent[]).map((n) => [n, found(n)])) as Record<RulesAgent, boolean>;
}

export type AgentSpec = {
  label: string;
  blurb: string;
  bin: string;
  docs: string;
  featured: boolean;
  rules: RuleAgent | null;
  /** Where the official installer puts the binary, for when it isn't on this process's PATH yet. */
  paths?: { unix: string[]; windows: string[] };
  /** Official installer, run as `bash -c` / `sh -c` or PowerShell. */
  install?: { shell: "bash" | "sh"; unix: string; windows: string };
  /** Exits 0 when signed in. Only the exit code is read: the output can hold an email address. */
  auth?: string[];
  signIn?: string;
};

export function catalog(home: string, localAppData: string): Record<AgentName, AgentSpec> {
  const local = (bin: string) => join(home, ".local", "bin", bin);
  return {
    claude: {
      label: WORDS.agent.claude,
      blurb: "Anthropic's coding agent",
      bin: "claude",
      docs: "https://code.claude.com/docs/en/setup",
      featured: true,
      rules: "claude",
      paths: { unix: [local("claude")], windows: [join(home, ".local", "bin", "claude.exe")] },
      install: { shell: "bash", unix: "curl -fsSL https://claude.ai/install.sh | bash", windows: "irm https://claude.ai/install.ps1 | iex" },
      auth: ["auth", "status"],
      signIn: "claude",
    },
    codex: {
      label: WORDS.agent.codex,
      blurb: "OpenAI's coding agent",
      bin: "codex",
      docs: "https://learn.chatgpt.com/docs/codex/cli",
      featured: true,
      rules: "codex",
      paths: { unix: [local("codex")], windows: [join(localAppData, "Programs", "OpenAI", "Codex", "bin", "codex.exe")] },
      install: { shell: "sh", unix: "curl -fsSL https://chatgpt.com/codex/install.sh | sh", windows: "irm https://chatgpt.com/codex/install.ps1 | iex" },
      auth: ["login", "status"],
      signIn: "codex login",
    },
    agy: {
      label: WORDS.agent.agy,
      blurb: "Google's coding agent (agy)",
      bin: "agy",
      docs: "https://antigravity.google/docs/cli/install",
      featured: true,
      rules: "gemini",
      paths: { unix: [local("agy")], windows: [join(localAppData, "agy", "bin", "agy.exe")] },
      install: { shell: "bash", unix: "curl -fsSL https://antigravity.google/cli/install.sh | bash", windows: "irm https://antigravity.google/cli/install.ps1 | iex" },
      // `agy login --status` exits 0 even on a fresh profile, so it can't tell us.
      signIn: "agy login",
    },
    gemini: { label: WORDS.agent.gemini, blurb: "Google's earlier CLI agent", bin: "gemini", docs: "https://github.com/google-gemini/gemini-cli", featured: false, rules: "gemini" },
    grok: { label: WORDS.agent.grok, blurb: "xAI's coding agent", bin: "grok", docs: "https://docs.grok.com/build/overview", featured: false, rules: null },
    copilot: { label: WORDS.agent.copilot, blurb: "GitHub's coding agent", bin: "copilot", docs: "https://docs.github.com/en/copilot/how-tos/set-up/install-copilot-cli", featured: false, rules: null },
    opencode: { label: WORDS.agent.opencode, blurb: "Open-source coding agent", bin: "opencode", docs: "https://opencode.ai/docs/", featured: false, rules: null },
    amp: { label: WORDS.agent.amp, blurb: "Sourcegraph's coding agent", bin: "amp", docs: "https://ampcode.com/docs/cli", featured: false, rules: null },
    qwen: { label: WORDS.agent.qwen, blurb: "Alibaba's coding agent", bin: "qwen", docs: "https://qwenlm.github.io/qwen-code-docs/en/users/overview/", featured: false, rules: null },
    droid: { label: WORDS.agent.droid, blurb: "Factory's coding agent", bin: "droid", docs: "https://app.factory.ai/cli", featured: false, rules: null },
    kilo: { label: WORDS.agent.kilo, blurb: "Open-source coding agent", bin: "kilo", docs: "https://kilo.ai/docs/cli", featured: false, rules: null },
    goose: { label: WORDS.agent.goose, blurb: "Open-source coding agent", bin: "goose", docs: "https://goose-docs.ai/docs/getting-started/installation", featured: false, rules: null },
    cursor: { label: WORDS.agent.cursor, blurb: "Cursor's agent in the terminal", bin: "cursor-agent", docs: "https://cursor.com/cli", featured: false, rules: null },
  };
}
