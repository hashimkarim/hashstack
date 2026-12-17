/**
 * Where each agent reads skills. Data only: when an agent moves its folder,
 * this is the one place to change. Sources: specs/done/stack/research.md, with
 * the recorded probe results (specs/done/stack/assets/probes.md).
 */
import type { AgentName, Confidence, ReaderRoot } from "./contract.ts";

/** A skills folder, relative to HOME for user roots or to a project for project roots. */
export const ROOTS: Record<ReaderRoot, string> = {
  claude: ".claude/skills",
  agents: ".agents/skills",
  codex: ".codex/skills",
  gemini: ".gemini/skills",
  cursor: ".cursor/skills",
  "gemini-config": ".gemini/config/skills",
  antigravity: ".gemini/antigravity-cli/skills",
  "claude-synced": ".claude/skills/synced",
};
/** The root the skills CLI keeps real skill folders in; it links them into the others. Its lockfile tracks only these. */
export const CLI_ROOT: ReaderRoot = "agents";
type Reads = Partial<Record<ReaderRoot, Confidence>>;

export const READERS: Partial<Record<AgentName, { user: Reads; project: Reads; plugins?: Confidence }>> = {
  // A folder holding .claude-plugin/plugin.json under ~/.claude/skills loads as a plugin (inventory.ts).
  claude: { user: { claude: "documented", "claude-synced": "documented" }, project: { claude: "documented" }, plugins: "documented" },
  // /etc/codex/skills is outside HOME and not scanned.
  codex: { user: { agents: "documented", codex: "unconfirmed" }, project: { agents: "documented" } },
  gemini: { user: { gemini: "probed", agents: "probed" }, project: { gemini: "documented", agents: "documented" } },
  // Its docs and the skills CLI's agent table disagree, so nothing here is confirmed.
  agy: {
    user: { "gemini-config": "unconfirmed", agents: "unconfirmed", antigravity: "unconfirmed", gemini: "unconfirmed" },
    project: { agents: "unconfirmed" },
  },
  // The docs URL now redirects elsewhere.
  cursor: { user: { cursor: "unconfirmed", agents: "unconfirmed" }, project: { agents: "unconfirmed", cursor: "unconfirmed" } },
};

/** The roots some agent reads in HOME, and in a project folder, in ROOTS order. */
export const USER_ROOTS = (Object.keys(ROOTS) as ReaderRoot[]).filter((r) => Object.values(READERS).some((x) => r in x.user));
export const PROJECT_ROOTS = (Object.keys(ROOTS) as ReaderRoot[]).filter((r) => Object.values(READERS).some((x) => r in x.project));
