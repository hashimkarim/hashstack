/**
 * Step text: the one owner of every line a preview, a confirm, the plan
 * printout and the apply stream show. A `Step`'s text is the whole line,
 * verb included. Plan steps come from `stepText`; every other write (rule
 * files, backups, profiles, deploy targets, config) has its builder here.
 * Shapes: specs/panel/data.md, "Steps".
 */
import type { ActionId, CliAction, Kept, Op, Step, StepKind, Steps, Warning } from "./contract.ts";
import { keyLabel } from "./plan.ts";
import { lowerArticle, WORDS } from "./words.ts";

const TITLES: Record<ActionId | CliAction, string> = WORDS.action;
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
export const step = (kind: StepKind, text: string, destructive = false): Step => ({ kind, text, destructive });
/** A plan step's kind: installing a program is an install like a skill's. */
const kindOf = (op: Op): StepKind => (op.op === "tool" ? "install" : op.op);

/** A plan step's line. `origin` names a disabled entry by where it came from. */
export function stepText(op: Op, origin: (disabledId: string) => string | undefined = () => undefined): string {
  switch (op.op) {
    case "enable": return `Enable ${origin(op.disabledId) ?? op.disabledId}`;
    case "disable": return `Disable ${keyLabel(op.key)}`;
    case "swap": return `Switch skills at ${origin(op.disabledId) ?? op.disabledId}: disable ${op.out}, bring back its disabled partner`;
    case "install": return `Install ${op.names.join(", ")} from ${op.repo}@${op.ref.slice(0, 12)}${op.scope === "global" ? "" : ` into ${op.scope.project}`}`;
    case "plugin": return `${op.enabled ? "Enable" : "Disable"} the Claude plugin ${op.id}`;
    case "tool": {
      const { label, install, check } = op.requirement;
      const how = "npm" in install ? `npm (${install.npm}@${install.version})` : `uv (${install.uv}==${install.version})`;
      const then = "then" in install ? (install.then ?? []).map((args) => `, then run ${check.bin[0]} ${args.join(" ")}`).join("") : "";
      return `Install ${lowerArticle(label)} with ${how}${then}`;
    }
    case "manual": return `Set up by hand: ${op.source}: ${op.note}`;
  }
}

type More = { warnings?: string[]; notices?: string[]; excluded?: string[]; kept?: Kept[]; intents?: { label: string }[] };

/** One `Steps` for an action: its title from words.ts, the steps in run order. `intents` only on a batch of changes. */
export function stepsOf(action: ActionId | CliAction, list: Step[], more: More = {}): Steps {
  return {
    action, title: TITLES[action], steps: list, warnings: more.warnings ?? [], notices: more.notices ?? [], excluded: more.excluded ?? [], kept: more.kept ?? [],
    ...(more.intents ? { intents: more.intents } : {}),
    nothingToDo: list.length === 0,
  };
}

/** A plan as `Steps`: each op's line, the selection's conflicts first among the warnings. `before` are steps that run ahead of the plan (a profile switch's rule files). */
export function toSteps(
  action: ActionId | CliAction,
  p: { ops: Op[]; origin?: (disabledId: string) => string | undefined; warnings: string[]; notices: string[]; resolved?: { warnings: Warning[] } },
  before: Step[] = [],
  more: Pick<More, "kept" | "intents"> = {},
): Steps {
  return stepsOf(action, [...before, ...p.ops.map((op) => step(kindOf(op), stepText(op, p.origin)))], {
    warnings: [...(p.resolved?.warnings ?? []).map((w) => `${w.refs.join(" + ")}: ${w.why}`), ...p.warnings],
    notices: p.notices,
    ...more,
  });
}

/** The lines of every write that isn't a plan step. Paths arrive in their `~` form. */
export const say = {
  backup: (files: number, dir: string) => step("backup", `Back up ${plural(files, "rule and settings file")} to ${dir}`),
  copyCore: (to: string) => step("write", `Copy hashstack's rules to ${to}`),
  pointRules: (file: string) => step("write", `Point ${file} at hashstack's rules`),
  refreshRules: (file: string) => step("write", `Refresh hashstack's rules in ${file}`),
  prependRules: (file: string) => step("write", `Add hashstack's rules to the top of ${file}`),
  setUpRules: (files: string[]) => step("write", `Set up hashstack's rules in ${files.join(", ")}`),
  deployPointer: (overlay: string) => step("write", `Add one line to your personal rules (${overlay}) so agents know where deploy targets live`),
  deploySave: (name: string, how: "new" | "replace" | "merge") =>
    step("write", `Save the deploy target ${name}${how === "replace" ? ", replacing the saved one" : how === "merge" ? ", merged into the saved one" : ""}`),
  deployRemove: (name: string) => step("remove", `Remove the deploy target ${name}`, true),
  setupDone: () => step("write", "Mark first-run setup done"),
  agentInstall: (label: string, command: string) => step("run", `Run the official ${label} installer: ${command}`),
  skillUpdate: (ref: string, have: string, pin: string, disabled: boolean) =>
    step("install", `Update ${ref} from ${have.slice(0, 12)} to the tested version ${pin.slice(0, 12)}${disabled ? "; it stays disabled" : ""}`),
  skillsUpdate: (name: string) => step("run", `Run skills update ${name}: your own skill moves to whatever its skills lockfile entry names`),
  pluginUpdate: (plugin: string) => step("run", `Run claude plugin update ${plugin}`),
  skillRemove: (origin: string) => step("remove", `Remove ${origin}, keeping a backup`, true),
  skillRestore: (origin: string) => step("restore", `Restore ${origin}`, true),
  manage: (path: string, ref: string) => step("write", `Let hashstack look after ${path} as ${ref}`),
  projectAdd: (dir: string) => step("write", `List the skills in ${dir} too`),
  projectRemove: (dir: string) => step("write", `Stop listing the skills in ${dir}; the folder and its skills stay as they are`),
  folderRules: (files: string[], dir: string) => step("write", `Write ${files.join(", ")} into ${dir}, with hashstack's rules written out`),
  folderUse: (dir: string, before: boolean) => step("write", `Make this the version ${dir} holds${before ? ", keeping the one before it" : ""}`),
  folderReplace: (parts: string[], dir: string, backups: string) => step("write", `Replace ${parts.join(", ")} in ${dir}, which ${parts.length === 1 ? "isn't" : "aren't"} as hashstack wrote ${parts.length === 1 ? "it" : "them"}; a copy goes into ${backups} first`, true),
  folderDrop: (parts: string[], dir: string) => step("remove", `Remove ${parts.join(", ")} from ${dir}: the profile doesn't have ${parts.length === 1 ? "it" : "them"} any more`, true),
  folderRecord: (dir: string) => step("write", `List in ${dir}/hashstack.json which files are hashstack's`),
  /** `plugin`: whose skills they are; null for your own. */
  folderCopy: (names: string[], plugin: string | null, dir: string) => step("write", `Copy ${plugin ? `the skills of ${plugin}` : "your own skills"} into ${dir}: ${names.join(", ")}`),
  folderWith: (dir: string, include: string[]) => step("write", include.length ? `From now on, ${dir} also gets ${include.join(", ")}` : `From now on, ${dir} gets only what the profile picks`),
  folderFollow: (dir: string, profile: string, on: boolean) => step("write", on ? `Keep ${dir} up to date without asking when ${profile} or hashstack's versions change` : `Stop keeping ${dir} up to date; it changes only when you apply it`),
  folderRemove: (dir: string) => step("remove", `Remove what hashstack put in ${dir}; everything else there stays`, true),
  hashstackPull: () => step("run", "Pull the newest hashstack into its checkout (git pull --ff-only)"),
  /** `replaces`: another saved profile has this name, and what it holds is lost. */
  profileSave: (name: string, replaces: boolean) => step("write", `Save your rule files and stack as the profile ${name}${replaces ? ", replacing what it holds now" : ""}, and make it active`, replaces),
  profileNew: (name: string, empty: boolean) => step("write", `Create the profile ${name}${empty ? ", empty" : " from your rule files and stack"}`),
  profileRemove: (name: string) => step("remove", `Remove the saved profile ${name}`, true),
  /** What a switch saves first; `rulesOnly`: using the active profile again keeps its saved choices. */
  profileKeep: (name: string, rulesOnly: boolean) => step("backup", `Save your current ${rulesOnly ? "rule files" : "setup"} as the profile ${name}`),
  profileUse: (name: string) => step("write", `Switch the rule files to the profile ${name}`),
  hookBackup: (files: number, dir: string) => step("backup", `Back up ${plural(files, "agent settings file")} to ${dir}`),
  hookAdd: (file: string, events: string[]) => step("write", `Add hashstack's live-sync hooks (${events.join(", ")}) to ${file}`),
  hookCreate: (file: string, events: string[]) => step("write", `Create ${file} with hashstack's live-sync hooks (${events.join(", ")})`),
  hookUpdate: (file: string) => step("write", `Bring hashstack's live-sync hooks in ${file} up to date`),
  hookRemove: (file: string) => step("remove", `Remove hashstack's live-sync hooks from ${file}`),
  backupPut: (path: string) => step("restore", `Put back ${path} from the backup`, true),
  backupRemove: (path: string) => step("remove", `Remove ${path}: it didn't exist when the backup was made`, true),
  /** Steps.excluded's line for a path a backup holds but restore leaves alone (profiles.ts NEVER_RESTORED). */
  neverRestored: (path: string) => `${path} is backed up but never restored: restore never writes Claude's settings`,
  profileSplit: (mine: string, ours: string) => [
    step("write", `Save your rule files and stack as the profile ${mine}`),
    step("write", `Create the profile ${ours} and switch to it`),
  ],
};
