// Coding agents the setup wizard knows about. Featured agents carry the
// vendor's official one-line installer and a sign-in check; the rest are
// detection plus a link to their own install guide.
//
// `rules` names the rule file hashstack wires for the agent (an entry of the
// CLI's AGENTS table), or null where hashstack doesn't wire one yet.

import { join } from "node:path";

export type AgentSpec = {
  label: string;
  blurb: string;
  bin: string;
  docs: string;
  featured: boolean;
  rules: "claude" | "codex" | "gemini" | null;
  /** Where the official installer puts the binary, for when it isn't on this process's PATH yet. */
  paths?: { unix: string[]; windows: string[] };
  /** Official installer, run as `bash -c` / `sh -c` or PowerShell. */
  install?: { shell: "bash" | "sh"; unix: string; windows: string };
  /** Exits 0 when signed in. Only the exit code is read: the output can hold an email address. */
  auth?: string[];
  signIn?: string;
};

export function catalog(home: string, localAppData: string): Record<string, AgentSpec> {
  const local = (bin: string) => join(home, ".local", "bin", bin);
  return {
    claude: {
      label: "Claude Code",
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
      label: "Codex",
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
      label: "Antigravity",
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
    gemini: { label: "Gemini CLI", blurb: "Google's earlier CLI agent", bin: "gemini", docs: "https://github.com/google-gemini/gemini-cli", featured: false, rules: "gemini" },
    grok: { label: "Grok Build", blurb: "xAI's coding agent", bin: "grok", docs: "https://docs.grok.com/build/overview", featured: false, rules: null },
    copilot: { label: "Copilot CLI", blurb: "GitHub's coding agent", bin: "copilot", docs: "https://docs.github.com/en/copilot/how-tos/set-up/install-copilot-cli", featured: false, rules: null },
    opencode: { label: "OpenCode", blurb: "Open-source coding agent", bin: "opencode", docs: "https://opencode.ai/docs/", featured: false, rules: null },
    amp: { label: "Amp", blurb: "Sourcegraph's coding agent", bin: "amp", docs: "https://ampcode.com/docs/cli", featured: false, rules: null },
    qwen: { label: "Qwen Code", blurb: "Alibaba's coding agent", bin: "qwen", docs: "https://qwenlm.github.io/qwen-code-docs/en/users/overview/", featured: false, rules: null },
    droid: { label: "Droid", blurb: "Factory's coding agent", bin: "droid", docs: "https://app.factory.ai/cli", featured: false, rules: null },
    kilo: { label: "Kilo Code", blurb: "Open-source coding agent", bin: "kilo", docs: "https://kilo.ai/docs/cli", featured: false, rules: null },
    goose: { label: "Goose", blurb: "Open-source coding agent", bin: "goose", docs: "https://goose-docs.ai/docs/getting-started/installation", featured: false, rules: null },
    cursor: { label: "Cursor CLI", blurb: "Cursor's agent in the terminal", bin: "cursor-agent", docs: "https://cursor.com/cli", featured: false, rules: null },
  };
}
