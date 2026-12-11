#!/usr/bin/env node
/**
 * hashstack — a curated agent stack you can keep or customize.
 *
 * Zero dependencies; runs directly on Node >= 23 (native type stripping).
 * Commands: init, status, enable, disable, doctor, update, secrets.
 * Nothing is changed without confirmation; status and doctor are read-only.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const HOME = homedir();
const CONFIG_DIR = join(HOME, ".config", "hashstack");
const CONFIG = join(CONFIG_DIR, "config.json");
const OVERLAY = join(CONFIG_DIR, "overlay");
const OVERLAY_RULES = join(OVERLAY, "AGENTS.md");
const CORE = join(ROOT, "core", "AGENTS.md");
const MARK_BEGIN = "<!-- hashstack:begin -->";
const MARK_END = "<!-- hashstack:end -->";

type Install = { kind: "skills-cli" | "claude-plugin" | "manual"; source: string; credit: string; note?: string; ref?: string | null; skills?: string[] };
type Bundle = { title: string; description: string; question: string; coming_soon?: boolean; installs?: Install[] };

const AGENTS: Record<string, { home: string; bin: string; rules: string | null }> = {
  claude: { home: join(HOME, ".claude"), bin: "claude", rules: join(HOME, ".claude", "CLAUDE.md") },
  codex: { home: join(HOME, ".codex"), bin: "codex", rules: join(HOME, ".codex", "AGENTS.md") },
  gemini: { home: join(HOME, ".gemini"), bin: "gemini", rules: join(HOME, ".gemini", "GEMINI.md") },
  cursor: { home: join(HOME, ".cursor"), bin: "cursor-agent", rules: null }, // project-level rules only
};

// ---------------------------------------------------------------- helpers
const read = (p: string) => readFileSync(p, "utf8");
const bundles = (): Record<string, Bundle> => {
  const { _comment, ...rest } = JSON.parse(read(join(ROOT, "bundles", "bundles.json")));
  return rest;
};
const loadConfig = (): { enabled: string[] } => (existsSync(CONFIG) ? JSON.parse(read(CONFIG)) : { enabled: [] });
function saveConfig(cfg: { enabled: string[] }) {
  mkdirSync(CONFIG_DIR, { recursive: true });
  writeFileSync(CONFIG, JSON.stringify(cfg, null, 2) + "\n");
}

function which(bin: string): boolean {
  return spawnSync(process.platform === "win32" ? "where" : "which", [bin], { stdio: "ignore" }).status === 0;
}

const detectAgents = (): Record<string, boolean> =>
  Object.fromEntries(Object.entries(AGENTS).map(([n, a]) => [n, existsSync(a.home) || which(a.bin)]));

let rl: ReturnType<typeof createInterface> | null = null;
async function confirm(prompt: string, assumeYes: boolean): Promise<boolean> {
  if (assumeYes) {
    console.log(`${prompt} [y/N] y  (--yes)`);
    return true;
  }
  if (!process.stdin.isTTY) return false;
  rl ??= createInterface({ input: process.stdin, output: process.stdout });
  try {
    const a = (await rl.question(`${prompt} [y/N] `)).trim().toLowerCase();
    return a === "y" || a === "yes";
  } catch {
    console.log("(input ended — assuming no)");
    return false;
  }
}

// ---------------------------------------------------------------- rule shims
/** Core text plus the user's overlay rules, embedded for agents without imports. */
function embeddedBlock(): string {
  let text = read(CORE);
  if (existsSync(OVERLAY_RULES)) text += `\n${read(OVERLAY_RULES)}`;
  return `${MARK_BEGIN}\n${text}\n${MARK_END}\n`;
}

/** Replace the marker block without regex, so core content can't break the substitution. */
function replaceBlock(existing: string, block: string): string {
  const start = existing.indexOf(MARK_BEGIN);
  const end = existing.indexOf(MARK_END);
  if (start === -1 || end === -1) return existing;
  return existing.slice(0, start) + block + existing.slice(end + MARK_END.length).replace(/^\n/, "");
}

async function wireRules(assumeYes: boolean) {
  const detected = detectAgents();

  if (detected.claude) {
    const f = AGENTS.claude.rules!;
    const existing = existsSync(f) ? read(f) : "";
    const imports = [`@${CORE}`, ...(existsSync(OVERLAY_RULES) ? [`@${OVERLAY_RULES}`] : [])];
    const missing = imports.filter((l) => !existing.includes(l));
    if (missing.length === 0) console.log(`ok      ${f} already imports the core`);
    else if (await confirm(`Prepend core import(s) to ${f}?`, assumeYes)) {
      mkdirSync(dirname(f), { recursive: true });
      writeFileSync(f, `${missing.join("\n")}\n\n${existing}`);
      console.log(`wired   ${f}`);
    }
  }

  for (const name of ["codex", "gemini"] as const) {
    if (!detected[name]) continue;
    const f = AGENTS[name].rules!;
    const existing = existsSync(f) ? read(f) : "";
    const block = embeddedBlock();
    if (existing.includes(MARK_BEGIN)) {
      const updated = replaceBlock(existing, block);
      if (updated === existing) console.log(`ok      ${f}`);
      else if (await confirm(`Refresh hashstack block in ${f}?`, assumeYes)) {
        writeFileSync(f, updated);
        console.log(`updated ${f}`);
      }
    } else if (await confirm(`Prepend hashstack core block to ${f}?`, assumeYes)) {
      mkdirSync(dirname(f), { recursive: true });
      writeFileSync(f, `${block}\n${existing}`);
      console.log(`wired   ${f}`);
    }
  }

  if (detected.cursor) console.log("note    Cursor reads project-level rules; add AGENTS.md per project.");
}

// ---------------------------------------------------------------- installs
/** Returns true only if this entry is actually in place (or informational). */
async function runInstall(e: Install, assumeYes: boolean): Promise<boolean> {
  console.log(`\n-> ${e.source}  [${e.credit}]`);
  if (e.kind === "skills-cli") {
    if (!which("npx")) {
      console.log("   needs Node.js (npx) on PATH.");
      return false;
    }
    const target = e.ref ? `${e.source}@${e.ref}` : e.source;
    // -g: hashstack wires user-level rule files, so skills install at the same
    // scope; without it the skills CLI auto-detects "project" and dumps into cwd.
    // -s per curated skill: an unfiltered add pulls the whole upstream repo.
    const picks = (e.skills ?? []).flatMap((s) => ["-s", s]);
    const label = e.skills ? ` (${e.skills.length} curated skills)` : "";
    if (!(await confirm(`   Run \`npx skills add -g ${target}\`${label}?`, assumeYes))) return false;
    return spawnSync("npx", ["-y", "skills", "add", "-g", target, ...picks], { stdio: "inherit" }).status === 0;
  }
  if (e.kind === "claude-plugin") {
    if (!which("claude")) {
      console.log("   needs Claude Code. See https://claude.com/claude-code");
      return false;
    }
    if (!(await confirm(`   Run \`claude plugin install ${e.source}\`?`, assumeYes))) return false;
    return spawnSync("claude", ["plugin", "install", e.source], { stdio: "inherit" }).status === 0;
  }
  console.log(`   ${e.note ?? "see credit link for install steps"}`);
  return true; // informational
}

// ---------------------------------------------------------------- context bill
function contextBill(): Array<[number, string]> {
  const rows: Array<[number, string]> = [];
  const seen = new Set<string>();
  for (const dir of [join(HOME, ".claude", "skills"), join(HOME, ".agents", "skills")]) {
    if (!existsSync(dir)) continue;
    for (const name of readdirSync(dir).sort()) {
      const f = join(dir, name, "SKILL.md");
      if (seen.has(name) || !existsSync(f)) continue;
      seen.add(name);
      const m = read(f).match(/^---\n([\s\S]*?)\n---/);
      rows.push([m ? m[1].length : 0, name]);
    }
  }
  return rows.sort((a, b) => b[0] - a[0]);
}

// ---------------------------------------------------------------- commands
function cmdStatus() {
  const cfg = loadConfig();
  const detected = detectAgents();
  console.log("agents :", Object.keys(detected).filter((k) => detected[k]).join(", ") || "none detected");
  console.log("enabled:", cfg.enabled.join(", ") || "none");
  console.log("\nbundles:");
  for (const [name, b] of Object.entries(bundles())) {
    const state = cfg.enabled.includes(name) ? "ENABLED" : b.coming_soon ? "coming soon" : "off";
    console.log(`  ${name.padEnd(10)} ${state.padEnd(12)} ${b.title}`);
  }
  const rows = contextBill();
  const total = rows.reduce((s, [n]) => s + n, 0);
  console.log(`\ncontext bill: ~${total} bytes (~${Math.floor(total / 4)} tokens) of always-on skill descriptions`);
  for (const [n, name] of rows.slice(0, 5)) console.log(`  ${String(n).padStart(6)}  ${name}`);
  if (rows.length > 5) console.log(`  ...and ${rows.length - 5} more (hashstack doctor shows all)`);
}

async function cmdEnable(name: string, assumeYes: boolean) {
  const all = bundles();
  const b = all[name];
  if (!b) {
    console.error(`unknown bundle: ${name}. Available: ${Object.keys(all).join(", ")}`);
    process.exitCode = 1;
    return;
  }
  if (b.coming_soon) {
    console.error(`${name} is not released yet: ${b.description}`);
    process.exitCode = 1;
    return;
  }
  let ok = true;
  for (const e of b.installs ?? []) ok = (await runInstall(e, assumeYes)) && ok;
  if (!ok) {
    console.log(`\nnot enabled: ${name} (an install was declined or failed — rerun when ready)`);
    process.exitCode = 1;
    return;
  }
  const cfg = loadConfig();
  if (!cfg.enabled.includes(name)) {
    cfg.enabled.push(name);
    saveConfig(cfg);
  }
  console.log(`\nenabled: ${name}`);
}

function cmdDisable(name: string) {
  const cfg = loadConfig();
  cfg.enabled = cfg.enabled.filter((n) => n !== name);
  saveConfig(cfg);
  const sources = (bundles()[name]?.installs ?? []).map((e) => e.source);
  console.log(`disabled: ${name}`);
  if (sources.length) {
    console.log("to remove its skills (and their context cost), run:");
    console.log("  npx skills remove   # interactive; these came from:");
    for (const s of sources) console.log(`    ${s}`);
  }
}

async function cmdInit(assumeYes: boolean) {
  console.log("hashstack init — a curated agent stack. Answer a few questions;");
  console.log("nothing installs without your confirmation.\n");
  const detected = detectAgents();
  console.log("agents :", Object.keys(detected).filter((k) => detected[k]).join(", ") || "none");
  if (!Object.values(detected).some(Boolean)) {
    console.log("\nNo coding agent found. Install one first, e.g. Claude Code:");
    console.log("  https://claude.com/claude-code");
    process.exitCode = 1;
    return;
  }

  mkdirSync(OVERLAY, { recursive: true });
  await wireRules(assumeYes);

  for (const [name, b] of Object.entries(bundles())) {
    if (b.coming_soon) continue;
    if (await confirm(`\n${b.question}\n  -> enable '${name}' (${b.title})?`, assumeYes)) {
      await cmdEnable(name, assumeYes);
    }
  }

  console.log(`\nDone. Personal rules go in ${OVERLAY_RULES} — updates never touch it;`);
  console.log("rerun `hashstack update` after editing it so embedded copies refresh.");
  console.log("`hashstack status` shows your context bill; keep it lean.");
}

function cmdDoctor() {
  console.log("read-only checks:\n");
  const detected = detectAgents();
  for (const [name, spec] of Object.entries(AGENTS)) {
    console.log(`  agent ${name.padEnd(7)} ${detected[name] ? "found" : "not found"}`);
    if (detected[name] && spec.rules && existsSync(spec.rules)) {
      const t = read(spec.rules);
      const wired = t.includes(`@${CORE}`) || t.includes(MARK_BEGIN);
      console.log(`        rules   ${wired ? "wired" : "NOT wired (run hashstack init)"}`);
    }
  }
  const lock = join(HOME, ".agents", ".skill-lock.json");
  console.log(`  skills lockfile ${existsSync(lock) ? "present" : "absent"} (${lock})`);
  console.log(`  overlay         ${existsSync(OVERLAY_RULES) ? OVERLAY_RULES : "none (optional)"}`);
  for (const [n, name] of contextBill()) console.log(`  ${String(n).padStart(6)}  ${name}`);
}

async function cmdUpdate(assumeYes: boolean) {
  if (existsSync(join(ROOT, ".git")) && (await confirm(`git pull hashstack at ${ROOT}?`, assumeYes))) {
    spawnSync("git", ["-C", ROOT, "pull", "--ff-only"], { stdio: "inherit" });
  }
  await wireRules(assumeYes); // refresh embedded core+overlay blocks
  if (which("npx") && (await confirm("Run `npx skills update`?", assumeYes))) {
    spawnSync("npx", ["-y", "skills", "update", "-y"], { stdio: "inherit" });
  }
  console.log("overlay untouched:", OVERLAY);
}

function cmdSecrets() {
  console.log(`hashstack coordinates secrets; it does not store them.

  CI secrets        gh secret set NAME            (GitHub Actions)
  local secrets     your OS keychain, or sops/age encrypted files
  SSH               ssh-keygen + ssh-copy-id; keys never leave ~/.ssh

Type values into hidden prompts of those tools — never paste a secret into
an AI chat; chats are transcripts.

An encrypted vault for deploy credentials (backup + new-machine restore)
is planned; it ships only after an independent security review.`);
}

// ---------------------------------------------------------------- main
async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  const yes = rest.includes("--yes") || rest.includes("-y");
  const arg = rest.find((a) => !a.startsWith("-"));
  switch (cmd) {
    case "init": await cmdInit(yes); break;
    case "status": cmdStatus(); break;
    case "doctor": cmdDoctor(); break;
    case "update": await cmdUpdate(yes); break;
    case "secrets": cmdSecrets(); break;
    case "enable":
      if (!arg) { console.error("usage: hashstack enable <bundle>"); process.exitCode = 1; break; }
      await cmdEnable(arg, yes);
      break;
    case "disable":
      if (!arg) { console.error("usage: hashstack disable <bundle>"); process.exitCode = 1; break; }
      cmdDisable(arg);
      break;
    default:
      console.log("usage: hashstack <init|status|enable|disable|doctor|update|secrets> [--yes]");
      if (cmd) process.exitCode = 1;
  }
  rl?.close();
}

main();
