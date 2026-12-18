/**
 * The stack manifest (`stack/manifest.json`): where skills come from, how
 * they're grouped into categories and presets, and which ones collide. Also
 * the connectors (`stack/connectors.json`), which name sources of the same
 * type, and skill identity. Pure, with no Node imports, so the panel's
 * bundle can share it: nothing else validates either file, and
 * stack-files.ts reads them. Shapes and rules: specs/done/stack/data.md,
 * plus the panel's additions (offer path, preset about, requirement
 * checks): specs/panel/data.md "Manifest additions". The curated summaries
 * (`stack/summaries.json`) are parsed here too: specs/panel/data.md
 * "Curated summaries".
 */

/** `"<sourceId>:<name>"`; the name is the skill's frontmatter name and may contain `::`. */
export type SkillRef = string;
/** `path`: the skill's SKILL.md at the pin, repo-relative, as the skills CLI's lockfile records it (`skillPath`). */
export type Offer = { name: string; licence?: string; credit?: string; path: string };
/** Programs that must all be on PATH, the first probed for a version. */
export type ProgramCheck = { bin: string[]; version?: { args: string[]; min: string } };
/**
 * How hashstack installs a requirement's program, as data, never a command
 * string: a package from a public registry at an exact version, through a
 * package manager already on PATH. `then`: argument lists run with the
 * requirement's first `bin` afterwards. specs/requirement-installs.md.
 */
export type Install = { npm: string; version: string } | { uv: string; version: string; then?: string[][] };
/**
 * Something a source needs. Labels and docs links only, never a value.
 * `check`: programs on PATH, or "by-hand" when only a person can tell.
 * `install`: the recipe hashstack may run for it (only with a program check).
 */
export type Requirement = { label: string; docs?: string; check?: ProgramCheck | "by-hand"; install?: Install };
/** A requirement hashstack can install: a program check and a recipe. */
export type Installable = Requirement & { check: ProgramCheck; install: Install };
export type SkillsCliSource = { kind: "skills-cli"; repo: string; ref: string; licence: string; credit: string; offer: Offer[]; requires?: Requirement[] };
export type ManualSource = { kind: "manual"; url: string; note: string; credit: string; licence?: string; requires?: Requirement[] };
export type Source = SkillsCliSource | ManualSource;
export type Check = { date: string; commits: Record<string, string>; note: string };
/** `about`: one plain sentence, at most 140 characters. */
export type Preset = { title: string; about: string; recommended?: boolean; picks: SkillRef[]; manual?: string[]; check?: Check };
export type Listing = { title: string; note: string; url: string };
export type Category = {
  title: string; description: string; question: string;
  presets: Record<string, Preset>;
  /** Sources offered in this category's own-mix picker beyond those its presets use. */
  sources?: string[];
  listed?: Listing[];
  comingSoon?: boolean;
};
export type Conflict = { refs: SkillRef[]; plugin?: string; why: string };
export type Manifest = { sources: Record<string, Source>; categories: Record<string, Category>; conflicts: Conflict[] };
/** An app of the author's that plugs into agents: one source, outside every category. Its skills are refs `<connectorId>:<name>`. */
export type Connector = { title: string; description: string; question: string; source: Source };
/** Curated one-sentence summaries: `summaryKey(repo, ref)` → skill name → summary. */
export type Summaries = Record<string, Record<string, string>>;

/** A name the skills CLI accepts for `-s`. Every name that reaches the CLI passes this. */
export const SKILL_NAME = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,99}$/;
/** A source, connector, category or preset id. */
export const MANIFEST_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
export const COMMIT = /^[0-9a-f]{40}$/;
export const REPO = /^[\w.-]+\/[\w.-]+$/;
/** A Claude plugin id, `<plugin>@<marketplace>`. */
export const PLUGIN = /^[\w.-]+@[\w.-]+$/;
/** A repo-relative path to a SKILL.md: no leading `/`, no `.` or `..` segment. */
export const SKILL_PATH = /^(?!.*(^|\/)\.{1,2}(\/|$))([\w.@-]+\/)*skill\.md$/i;
/** A program name looked up on PATH: no path separators. */
const BIN = /^[A-Za-z0-9][\w.+-]{0,63}$/;
/** A version probe's argument: a plain word or flag, nothing a shell would read (Windows runs probes through one). */
const ARG = /^-{0,2}[A-Za-z0-9][\w.-]*$/;
const VERSION = /^\d+(\.\d+){0,2}$/;
/** A recipe's npm package: `[@scope/]name`. */
const NPM_PACKAGE = /^(@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/;
/** A recipe's PyPI name, optionally with `[extras]`. */
const PYPI_PACKAGE = /^[A-Za-z0-9]([A-Za-z0-9._-]*[A-Za-z0-9])?(\[[A-Za-z0-9._-]+(,[A-Za-z0-9._-]+)*\])?$/;
/** A recipe pins an exact `x.y.z`. */
const EXACT_VERSION = /^\d+\.\d+\.\d+$/;
/** A recipe's follow-up argument: a plain word, nothing a shell would read. */
const THEN_ARG = /^[A-Za-z0-9._=-]+$/;
/** The longest a preset's `about` or a curated summary may be. */
const SENTENCE_MAX = 140;
const SUMMARY_KEY = /^[\w.-]+\/[\w.-]+@[0-9a-f]{40}$/;
const SENTENCE_END = /[.!?]["')\]]*$/;
const SENTENCE_BREAK = /[.!?]["')\]]*\s/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const URL_RE = /^https:\/\/\S+$/;

export const refOf = (source: string, name: string): SkillRef => `${source}:${name}`;
/** Splits at the first colon: source ids never contain one, skill names may. */
export function splitRef(ref: SkillRef): { source: string; name: string } {
  const i = ref.indexOf(":");
  return i < 0 ? { source: ref, name: "" } : { source: ref.slice(0, i), name: ref.slice(i + 1) };
}
/** The folder the skills CLI installs a skill into: `stitch::generate-design` → `stitch-generate-design`. */
export const folderOf = (name: string) => name.toLowerCase().replace(/[^a-z0-9._]+/g, "-").replace(/^-+|-+$/g, "");

/**
 * The skills-cli source a ref names, with its offer when the source offers
 * it (else `offer` is undefined: a show-all pick, if its listing has it).
 * Undefined when the ref names no skills-cli source.
 */
export function offerOf(sources: Record<string, Source>, ref: SkillRef): { source: SkillsCliSource; name: string; offer?: Offer } | undefined {
  const { source, name } = splitRef(ref);
  const s = Object.hasOwn(sources, source) ? sources[source] : undefined;
  return s?.kind === "skills-cli" ? { source: s, name, offer: s.offer.find((o) => o.name === name) } : undefined;
}

/** The key a source's summaries sit under in `stack/summaries.json`. */
export const summaryKey = (repo: string, ref: string) => `${repo}@${ref}`;

/** Reads as an English sentence: starts with a capital letter or a digit and ends in `.`, `!` or `?`. */
export const isSentence = (text: string) => /^[A-Z0-9]/.test(text) && SENTENCE_END.test(text);

/** Every source by id: the manifest's and each connector's. Connector ids never reuse a source id. */
export const allSources = (manifest: Manifest, connectors: Record<string, Connector>): Record<string, Source> =>
  ({ ...manifest.sources, ...Object.fromEntries(Object.entries(connectors).map(([id, c]) => [id, c.source])) });

/** The package manager a recipe runs. */
export const managerOf = (install: Install): "npm" | "uv" => ("npm" in install ? "npm" : "uv");
/** Whether hashstack can install a requirement: it has a recipe (the manifest checker guarantees the program check that goes with one). */
export const isInstallable = (r: Requirement): r is Installable => r.install !== undefined && typeof r.check === "object";

const isObj = (v: unknown): v is Record<string, any> => typeof v === "object" && v !== null && !Array.isArray(v);

/** The checks both files share; each problem is collected, never thrown. */
function checker() {
  const errors: string[] = [];
  const err = (path: string, msg: string) => errors.push(`${path}: ${msg}`);
  const str = (v: unknown, path: string, re?: RegExp) => {
    if (typeof v !== "string" || !v.trim()) err(path, "must be a non-empty string");
    else if (re && !re.test(v)) err(path, `doesn't match ${re}`);
  };
  const only = (o: Record<string, unknown>, path: string, allowed: string[]) => {
    for (const k of Object.keys(o)) if (!allowed.includes(k)) err(`${path}.${k}`, "unknown key");
  };
  const requires = (v: unknown, path: string) => {
    if (v === undefined) return;
    if (!Array.isArray(v)) return err(path, "must be a list");
    v.forEach((r, i) => {
      if (!isObj(r)) return err(`${path}[${i}]`, "must be an object");
      only(r, `${path}[${i}]`, ["label", "docs", "check", "install"]); // a value has nowhere to go
      str(r.label, `${path}[${i}].label`);
      if (r.docs !== undefined) str(r.docs, `${path}[${i}].docs`, URL_RE);
      if (r.check !== undefined && r.check !== "by-hand") check(r.check, `${path}[${i}].check`);
      if (r.install === undefined) return;
      // A recipe needs a program to verify the install with.
      if (!isObj(r.check)) err(`${path}[${i}].install`, "needs a check with bin");
      install(r.install, `${path}[${i}].install`);
    });
  };
  const install = (v: unknown, path: string) => {
    if (!isObj(v)) return err(path, "must be an object");
    if ("npm" in v === "uv" in v) return err(path, "must name exactly one of npm or uv");
    if ("npm" in v) {
      only(v, path, ["npm", "version"]);
      str(v.npm, `${path}.npm`, NPM_PACKAGE);
    } else {
      only(v, path, ["uv", "version", "then"]);
      str(v.uv, `${path}.uv`, PYPI_PACKAGE);
      if (v.then !== undefined) {
        if (!Array.isArray(v.then)) err(`${path}.then`, "must be a list of argument lists");
        else v.then.forEach((args: unknown, i: number) => {
          if (!Array.isArray(args) || !args.length) return err(`${path}.then[${i}]`, "must list at least one argument");
          args.forEach((a: unknown, j: number) => str(a, `${path}.then[${i}][${j}]`, THEN_ARG));
        });
      }
    }
    str(v.version, `${path}.version`, EXACT_VERSION);
  };
  const check = (c: unknown, path: string) => {
    if (!isObj(c)) return err(path, `must be "by-hand" or an object`);
    only(c, path, ["bin", "version"]);
    if (!Array.isArray(c.bin) || !c.bin.length) err(`${path}.bin`, "must name at least one program");
    else c.bin.forEach((b: unknown, i: number) => str(b, `${path}.bin[${i}]`, BIN));
    if (c.version === undefined) return;
    if (!isObj(c.version)) return err(`${path}.version`, "must be an object");
    only(c.version, `${path}.version`, ["args", "min"]);
    if (!Array.isArray(c.version.args) || !c.version.args.length) err(`${path}.version.args`, "must list the probe's arguments");
    else c.version.args.forEach((a: unknown, i: number) => str(a, `${path}.version.args[${i}]`, ARG));
    str(c.version.min, `${path}.version.min`, VERSION);
  };
  /** One source, either kind; undefined when it isn't even an object. */
  const source = (s: unknown, path: string): Source | undefined => {
    if (!isObj(s)) { err(path, "must be an object"); return undefined; }
    const kind = s.kind ?? "skills-cli";
    if (kind === "skills-cli") {
      only(s, path, ["kind", "repo", "ref", "licence", "credit", "offer", "requires"]);
      str(s.repo, `${path}.repo`, REPO);
      str(s.ref, `${path}.ref`, COMMIT);
      str(s.licence, `${path}.licence`);
      str(s.credit, `${path}.credit`);
      if (!Array.isArray(s.offer) || !s.offer.length) err(`${path}.offer`, "must list at least one skill");
      else {
        const seen = new Set<string>();
        s.offer.forEach((o: unknown, i: number) => {
          const op = `${path}.offer[${i}]`;
          if (!isObj(o)) return err(op, "must be an object");
          only(o, op, ["name", "licence", "credit", "path"]);
          str(o.name, `${op}.name`, SKILL_NAME);
          str(o.path, `${op}.path`, SKILL_PATH);
          if (seen.has(o.name)) err(op, `offers ${o.name} twice`);
          seen.add(o.name);
          if (o.licence !== undefined) str(o.licence, `${op}.licence`);
          if (o.credit !== undefined) str(o.credit, `${op}.credit`);
        });
      }
    } else if (kind === "manual") {
      only(s, path, ["kind", "url", "note", "credit", "licence", "requires"]);
      str(s.url, `${path}.url`, URL_RE);
      str(s.note, `${path}.note`);
      str(s.credit, `${path}.credit`);
      if (s.licence !== undefined) str(s.licence, `${path}.licence`);
    } else err(`${path}.kind`, `must be "skills-cli" or "manual"`);
    requires(s.requires, `${path}.requires`);
    return { ...s, kind } as Source;
  };
  return { errors, err, str, only, source };
}

/** The validated manifest, or every problem found. */
export function parseManifest(json: unknown): Manifest | string[] {
  const { errors, err, str, only, source } = checker();
  if (!isObj(json)) return ["manifest: must be an object"];
  only(json, "manifest", ["_comment", "sources", "categories", "conflicts"]);
  if (!isObj(json.sources)) return [...errors, "sources: must be an object"];
  if (!isObj(json.categories)) return [...errors, "categories: must be an object"];

  const sources: Record<string, Source> = {};
  for (const [id, s] of Object.entries(json.sources)) {
    const path = `sources.${id}`;
    if (!MANIFEST_ID.test(id)) err(path, "id must be lowercase letters, digits and dashes");
    const parsed = source(s, path);
    if (parsed) sources[id] = parsed;
  }

  const offered = (ref: unknown): boolean => {
    if (typeof ref !== "string") return false;
    const { source, name } = splitRef(ref);
    const s = sources[source];
    return s?.kind === "skills-cli" && Array.isArray(s.offer) && s.offer.some((o) => o?.name === name);
  };
  const used = new Set<string>();

  for (const [id, c] of Object.entries(json.categories)) {
    const path = `categories.${id}`;
    if (!MANIFEST_ID.test(id)) err(path, "id must be lowercase letters, digits and dashes");
    if (!isObj(c)) { err(path, "must be an object"); continue; }
    only(c, path, ["title", "description", "question", "presets", "sources", "listed", "comingSoon"]);
    for (const k of ["title", "description", "question"]) str(c[k], `${path}.${k}`);
    if (!isObj(c.presets)) { err(`${path}.presets`, "must be an object"); continue; }
    if (c.comingSoon === true && Object.keys(c.presets).length) err(`${path}.presets`, "a coming-soon category has no presets");
    let recommended = 0;
    for (const [pid, p] of Object.entries(c.presets)) {
      const pp = `${path}.presets.${pid}`;
      if (!MANIFEST_ID.test(pid)) err(pp, "id must be lowercase letters, digits and dashes");
      if (!isObj(p)) { err(pp, "must be an object"); continue; }
      only(p, pp, ["title", "about", "recommended", "picks", "manual", "check"]);
      str(p.title, `${pp}.title`);
      str(p.about, `${pp}.about`);
      if (typeof p.about === "string" && p.about.length > SENTENCE_MAX) err(`${pp}.about`, `is ${p.about.length} characters; at most ${SENTENCE_MAX}`);
      if (p.recommended === true) recommended++;
      if (!Array.isArray(p.picks)) err(`${pp}.picks`, "must be a list");
      else for (const r of p.picks) {
        if (!offered(r)) err(`${pp}.picks`, `${String(r)} is not offered by its source`);
        else used.add(splitRef(r).source);
      }
      for (const m of p.manual ?? []) {
        if (sources[m]?.kind !== "manual") err(`${pp}.manual`, `${m} is not a manual source`);
        else used.add(m);
      }
      if (Array.isArray(p.picks) && !p.picks.length && !(p.manual ?? []).length) err(pp, "picks nothing");
      if (p.check === undefined) { if (p.recommended !== true) err(`${pp}.check`, "every preset that isn't recommended needs a dated check"); }
      else if (!isObj(p.check)) err(`${pp}.check`, "must be an object");
      else {
        only(p.check, `${pp}.check`, ["date", "commits", "note"]);
        str(p.check.date, `${pp}.check.date`, DATE);
        str(p.check.note, `${pp}.check.note`);
        if (!isObj(p.check.commits)) err(`${pp}.check.commits`, "must be an object");
        else for (const [sid, sha] of Object.entries(p.check.commits)) {
          if (!sources[sid]) err(`${pp}.check.commits.${sid}`, "unknown source");
          str(sha, `${pp}.check.commits.${sid}`, COMMIT);
        }
      }
    }
    if (recommended > 1) err(`${path}.presets`, "at most one preset may be recommended");
    for (const sid of c.sources ?? []) {
      if (sources[sid]?.kind !== "skills-cli") err(`${path}.sources`, `${sid} is not a skills-cli source`);
      else used.add(sid);
    }
    (c.listed ?? []).forEach((l: unknown, i: number) => {
      const lp = `${path}.listed[${i}]`;
      if (!isObj(l)) return err(lp, "must be an object");
      only(l, lp, ["title", "note", "url"]);
      str(l.title, `${lp}.title`);
      str(l.note, `${lp}.note`);
      str(l.url, `${lp}.url`, URL_RE);
    });
  }
  for (const id of Object.keys(sources)) if (!used.has(id)) err(`sources.${id}`, "no category uses it");

  const conflicts = json.conflicts ?? [];
  if (!Array.isArray(conflicts)) err("conflicts", "must be a list");
  else conflicts.forEach((c: unknown, i: number) => {
    const path = `conflicts[${i}]`;
    if (!isObj(c)) return err(path, "must be an object");
    only(c, path, ["refs", "plugin", "why"]);
    str(c.why, `${path}.why`);
    if (!Array.isArray(c.refs) || !c.refs.length) return err(`${path}.refs`, "must list skills");
    for (const r of c.refs) if (!offered(r)) err(`${path}.refs`, `${String(r)} is not offered by its source`);
    if (c.plugin !== undefined) str(c.plugin, `${path}.plugin`, PLUGIN);
    else if (c.refs.length < 2) err(`${path}.refs`, "a conflict between skills names at least two");
  });

  if (errors.length) return errors;
  return { sources, categories: json.categories as Record<string, Category>, conflicts: conflicts as Conflict[] };
}

/** The validated connectors, or every problem found. `manifest` keeps their ids apart from its source ids, so every ref names one source. */
export function parseConnectors(json: unknown, manifest: Manifest): Record<string, Connector> | string[] {
  const { errors, err, str, only, source } = checker();
  if (!isObj(json)) return ["connectors: must be an object"];
  only(json, "connectors file", ["_comment", "connectors"]);
  if (!isObj(json.connectors)) return [...errors, "connectors: must be an object"];
  const out: Record<string, Connector> = {};
  for (const [id, c] of Object.entries(json.connectors)) {
    const path = `connectors.${id}`;
    if (!MANIFEST_ID.test(id)) err(path, "id must be lowercase letters, digits and dashes");
    if (Object.hasOwn(manifest.sources, id)) err(path, "id is already a manifest source id");
    if (!isObj(c)) { err(path, "must be an object"); continue; }
    only(c, path, ["title", "description", "question", "source"]);
    for (const k of ["title", "description", "question"]) str(c[k], `${path}.${k}`);
    const parsed = source(c.source, `${path}.source`);
    if (parsed) out[id] = { ...(c as Connector), source: parsed };
  }
  return errors.length ? errors : out;
}

/**
 * The validated summaries, or every problem found. Shape only: a key for a
 * commit that is no longer pinned still parses (it is simply never
 * matched); scripts/check-pins.ts is what fails on it.
 */
export function parseSummaries(json: unknown): Summaries | string[] {
  const { errors, err, only } = checker();
  if (!isObj(json)) return ["summaries file: must be an object"];
  only(json, "summaries file", ["version", "summaries"]);
  if (json.version !== 1) err("version", "must be 1");
  if (!isObj(json.summaries)) return [...errors, "summaries: must be an object"];
  for (const [key, names] of Object.entries(json.summaries)) {
    const path = `summaries.${key}`;
    if (!SUMMARY_KEY.test(key)) err(path, "key must be <owner/repo>@<40-hex sha>");
    if (!isObj(names)) { err(path, "must be an object"); continue; }
    for (const [name, text] of Object.entries(names)) {
      const p = `${path}.${name}`;
      if (!SKILL_NAME.test(name)) err(p, "is not a skill name");
      if (typeof text !== "string" || !text.trim()) err(p, "must be a non-empty string");
      else if (text.length > SENTENCE_MAX) err(p, `is ${text.length} characters; at most ${SENTENCE_MAX}`);
      else if (!isSentence(text) || SENTENCE_BREAK.test(text)) err(p, "must be one sentence");
    }
  }
  return errors.length ? errors : (json.summaries as Summaries);
}
