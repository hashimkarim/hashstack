/**
 * The action allowlist: every action the panel (and gpui) may ask the server
 * to run, as the CLI command it runs and the same command's dry run. The
 * body's shape is checked here, so no value can reach a command line as a
 * flag or a path it shouldn't be; what a name means (a saved profile, a
 * connector, a category) is the CLI's to check, and its dry run refuses it.
 * The server runs an action only after its preview succeeded for the same
 * body (src/ui.ts). Shapes: specs/panel/data.md, "Actions".
 */
import { isAbsolute } from "node:path";
import { catalog } from "./agents.ts";
import { changesOf } from "./changes.ts";
import type { ActionId } from "./contract.ts";
import { checkProfile, NAME as DEPLOY_NAME, type Profile } from "./deploy.ts";
import { DISABLED_ID, SKILL_BACKUP_ID } from "./disable.ts";
import { isInclude } from "./folder-copies.ts";
import { isRuleAgent } from "./folders.ts";
import { MANIFEST_ID, PLUGIN, SKILL_NAME, splitRef } from "./manifest.ts";
import { BACKUP_ID, PROFILE_NAME } from "./profiles.ts";

type Body = Record<string, unknown>;
type Refused = { error: string };
export type ActionSpec = {
  /** The CLI args. */
  args(body: Body): string[] | Refused;
  /** The same command with `--dry-run --json`: it prints one Steps and changes nothing. */
  preview(body: Body): string[] | Refused;
  /** The command line the panel shows, when the args hold values not to echo. */
  shown?(body: Body): string;
  /** What both the command and its dry run read on stdin (a batch of changes); called only once args passed. */
  input?(body: Body): string;
  destructive: boolean;
};

/**
 * An action from its command: `tail(body)` is the command without `--yes` or
 * `--dry-run`. `yes`: the command asks first, so the action answers yes.
 */
function command(tail: (b: Body) => string[] | Refused, opts: { yes?: boolean; destructive?: boolean; shown?: (b: Body) => string; input?: (b: Body) => string } = {}): ActionSpec {
  const yes = opts.yes ?? true;
  const withTail = (b: Body, more: string[]) => {
    const t = tail(b);
    return Array.isArray(t) ? [...t, ...more] : t;
  };
  return { args: (b) => withTail(b, yes ? ["--yes"] : []), preview: (b) => withTail(b, ["--dry-run", "--json"]), destructive: opts.destructive ?? false, ...(opts.shown ? { shown: opts.shown } : {}), ...(opts.input ? { input: opts.input } : {}) };
}

const named = (v: unknown, re: RegExp): v is string => typeof v === "string" && re.test(v);
/** An absolute folder path, at most 1024 characters; the CLI's checkProjectDir checks the rest. */
const folder = (v: unknown): v is string => typeof v === "string" && v.length <= 1024 && !v.includes("\0") && isAbsolute(v);
/** Up to 64 strings shaped like refs (`<source>:<skill>`), or null. Whether each may be picked is the CLI's rule. */
function refList(v: unknown): string[] | null {
  const ok = Array.isArray(v) && v.length <= 64 && v.every((r) => typeof r === "string" && MANIFEST_ID.test(splitRef(r).source) && SKILL_NAME.test(splitRef(r).name));
  return ok ? (v as string[]) : null;
}
const str = (v: unknown, max: number): string | undefined | null => (v == null || v === "" ? undefined : typeof v === "string" && v.length <= max ? v : null);

/** A deploy target from the page, checked by the CLI's own rules before anything reaches a command line. */
function deployTail(b: Body): string[] | Refused {
  const t = (b.target ?? {}) as Body;
  const fields = { kind: str(t.kind, 64), host: str(t.host, 255), user: str(t.user, 64), url: str(t.url, 2048), notes: str(t.notes, 4000) };
  if (typeof t.name !== "string" || Object.values(fields).includes(null)) return { error: "malformed target" };
  const port = t.port == null || t.port === "" ? undefined : Number(t.port);
  const secrets: Record<string, string> = {};
  if (!Array.isArray(t.secrets) || t.secrets.length > 32) return { error: "malformed target" };
  for (const x of t.secrets as Body[]) {
    if (typeof x?.key !== "string" || typeof x?.ref !== "string" || x.ref.length > 512) return { error: "malformed target" };
    secrets[x.key] = x.ref;
  }
  const profile: Profile = { secrets };
  for (const [k, v] of Object.entries(fields)) if (v) profile[k as "kind"] = v;
  if (port !== undefined) profile.port = port;
  const err = checkProfile(t.name, profile);
  if (err) return { error: err };
  const args = ["deploy", "add", t.name, "--replace"];
  for (const [k, v] of Object.entries(fields)) if (v) args.push(`--${k}`, v);
  if (port !== undefined) args.push("--port", String(port));
  for (const [k, ref] of Object.entries(secrets)) args.push("--secret", `${k}=${ref}`);
  return args;
}

const id = (cmd: string[], what = "unknown skill") => (b: Body) => (named(b.id, DISABLED_ID) ? [...cmd, b.id] : { error: what });
const profile = (sub: string) => (b: Body) => (named(b.name, PROFILE_NAME) ? ["profile", sub, b.name] : { error: "profile names are lowercase letters, digits and dashes" });
function batchOf(b: Body): { input?: string; error?: string } {
  try {
    return { input: JSON.stringify({ version: 1, intents: changesOf({ version: 1, intents: b.intents }) }) };
  } catch (e) {
    return { error: (e as Error).message };
  }
}
const CUSTOM_FOLDER: Refused = { error: "a folder is an absolute path" };
const category = (b: Body) => named(b.category, MANIFEST_ID);

export const ACTIONS: Record<ActionId, ActionSpec> = {
  "stack-apply": command(() => ["stack", "apply"]),
  "skill-remove": command(id(["remove"]), { destructive: true }),
  "skill-restore": command((b) => (named(b.backup, SKILL_BACKUP_ID) ? ["restore", b.backup] : { error: "unknown backup" }), { destructive: true }),
  "skill-update": command(id(["skill", "update"])),
  "skill-update-all": command(() => ["skill", "update", "--all"]),
  "stack-manage": command(id(["stack", "manage"])),
  "plugin-update": command((b) => (named(b.id, PLUGIN) ? ["plugin", "update", b.id] : { error: "unknown plugin" })),
  "rules-refresh": command(() => ["rules", "refresh"]),
  // The setup's two answers for rule files that already hold your own rules.
  "rules-setup": command(() => ["rules", "setup", "--backup"]),
  "rules-profiles": command(() => ["profile", "split"]),
  backup: command(() => ["backup"], { yes: false }),
  "backup-restore": command((b) => (named(b.backup, BACKUP_ID) ? ["restore", b.backup] : { error: "unknown backup" }), { destructive: true }),
  "profile-use": command(profile("use")),
  "profile-save": command(profile("save"), { yes: false }),
  "profile-new": command((b) => { const t = profile("new")(b); return Array.isArray(t) && b.empty === true ? [...t, "--empty"] : t; }, { yes: false }),
  "profile-remove": command(profile("remove"), { yes: false, destructive: true }),
  // A project folder: its shape here, the rest by checkProjectDir in the CLI.
  "projects-add": command((b) => (folder(b.dir) ? ["projects", "add", b.dir] : { error: "a project folder is an absolute path" })),
  // Matched against the listed folders by the CLI, which refuses one that isn't listed.
  "projects-remove": command((b) => (folder(b.dir) ? ["projects", "remove", b.dir] : { error: "a project folder is an absolute path" })),
  // A custom folder (specs/folders): its shape here, what may be written there by the CLI. `with` answers what to add beside the profile's picks.
  "folder-add": command((b) => {
    if (!folder(b.dir)) return CUSTOM_FOLDER;
    if (!named(b.profile, PROFILE_NAME)) return { error: "unknown profile" };
    if (b.agent !== undefined && !isRuleAgent(b.agent)) return { error: "unknown agent" };
    if (!Array.isArray(b.with) || !b.with.every(isInclude)) return { error: "unknown skills to add" };
    return ["folder", "add", b.dir, "--profile", b.profile, ...(b.agent ? ["--agent", b.agent] : []), "--with", b.with.join(",") || "none", ...(b.follow === true ? ["--follow"] : [])];
  }),
  "folder-apply": command((b) => (folder(b.dir) ? ["folder", "apply", b.dir] : CUSTOM_FOLDER)),
  "folder-follow": command((b) => (folder(b.dir) ? ["folder", "follow", b.dir, b.on === true ? "on" : "off"] : CUSTOM_FOLDER)),
  "folder-remove": command((b) => (folder(b.dir) ? ["folder", "remove", b.dir] : CUSTOM_FOLDER), { destructive: true }),
  // The project path reaches the skills CLI only as its working directory.
  try: command((b) => {
    if (!category(b)) return { error: "unknown category" };
    if (!folder(b.project)) return { error: "a project folder is an absolute path" };
    if (b.preset !== undefined) return named(b.preset, MANIFEST_ID) ? ["try", b.category as string, b.preset, "--project", b.project] : { error: "unknown preset" };
    const picks = refList(b.picks);
    return picks?.length ? ["try", b.category as string, ...picks, "--project", b.project] : { error: "unknown skill" };
  }),
  "deploy-save": command(deployTail, { shown: (b) => `deploy add ${String((b.target as Body | undefined)?.name)}` }),
  "deploy-remove": command((b) => (named(b.name, DEPLOY_NAME) ? ["deploy", "remove", b.name] : { error: "unknown deploy target" }), { yes: false, destructive: true }),
  // Only catalog ids with an official installer; the command itself comes from the catalog, never the request.
  "agent-install": command((b) => {
    const installable = Object.entries(catalog("", "")).filter(([, s]) => s.install).map(([k]) => k);
    return typeof b.name === "string" && installable.includes(b.name) ? ["agents", "install", b.name] : { error: "unknown agent" };
  }),
  "setup-done": command(() => ["init", "--done"], { yes: false }),
  "hashstack-update": command(() => ["update"]),
  "hook-install": command(() => ["hook", "install"]),
  "hook-uninstall": command(() => ["hook", "uninstall"]),
  // A batch of intents on stdin: its shape here (changesOf), what each means by the CLI's `intend`, whose refusal is the preview's answer.
  "changes-apply": command((b) => {
    const { error } = batchOf(b);
    return error ? { error } : ["stack", "apply", "--changes", "-"];
  }, { input: (b) => batchOf(b).input! }),
};

/** The spec for a request's `action`, or undefined: only own keys, so `constructor` isn't an action. */
export const actionOf = (action: unknown): ActionSpec | undefined => (typeof action === "string" && Object.hasOwn(ACTIONS, action) ? ACTIONS[action as ActionId] : undefined);
