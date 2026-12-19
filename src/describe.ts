/**
 * Any skill, on disk, disabled or only offered: its description, token
 * figure and SKILL.md text, by row id or by ref. `own` is the one
 * description rule and `tokensFor` the one token rule; category cards,
 * presets and compare call them too. Everything here reads the disk, the
 * disabled store and the caches, except `text`, which may fetch once
 * through the Fetcher port (src/fetch.ts) and caches what it got. SKILL.md
 * is plain text, never HTML. Shapes: specs/panel/data.md "Skill
 * description and text".
 */
import { closeSync, existsSync, fstatSync, openSync, readFileSync, readSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { allSources, COMMIT, folderOf, offerOf, refOf, REPO, SKILL_NAME, SKILL_PATH, splitRef, summaryKey, type Manifest, type Offer, type SkillRef, type SkillsCliSource } from "./manifest.ts";
import { switchOf } from "./changes.ts";
import type { ActionId, Similar, SkillDescription, SkillRow, SkillState, SkillText, Tokens } from "./contract.ts";
import type { DisabledMeta } from "./disable.ts";
import { DISABLED_ID, storedSkillMd } from "./disable.ts";
import { rawUrl, treeUrl, type Fetcher } from "./fetch.ts";
import { frontmatter, idOf, similarPairs, tokensOf } from "./inventory.ts";
import { live, slotKey } from "./plan.ts";
import { picksOf } from "./selection.ts";
import type { Listed } from "./skills-cli.ts";
import { offerInLock, type StackRead } from "./stack-state.ts";
import { writeJson, writeText } from "./store.ts";
import { cached } from "./upstream.ts";
import { WORDS } from "./words.ts";

/** The most of a SKILL.md that is read, shown and cached. */
export const TEXT_LIMIT = 256 * 1024;

/** A skill as describe finds it. */
export type Found = {
  name: string;
  ref: SkillRef | null;
  /** Its inventory row: on disk, a broken link, or disabled. */
  row: SkillRow | undefined;
  /** Its disabled store entry, when it is disabled. */
  stored: DisabledMeta | undefined;
  /** The skills-cli source it comes from, at its pin, with its offer when curated. */
  source: { id: string; source: SkillsCliSource; offer: Offer | undefined } | undefined;
};

// ---------------------------------------------------------------- finding a skill

const byId = (read: StackRead) => new Map(read.rows().map((r) => [r.id, r]));
const sourceOf = (read: StackRead, ref: SkillRef): Found["source"] => {
  const hit = offerOf(allSources(read.manifest, read.connectors), ref);
  return hit && { id: splitRef(ref).source, source: hit.source, offer: hit.offer };
};

/**
 * A ref's skill, without checking that it may be picked: of two picks that
 * share a folder, the disabled entry says which one is disabled, and a row
 * on disk is this ref's only when its install record (or, unrecorded, your
 * own skill in that folder) says so.
 */
export function findRef(read: StackRead, ref: SkillRef): Found {
  const { name } = splitRef(ref);
  const rec = read.installRecord[ref];
  const id = idOf(slotKey(rec, name));
  const here = byId(read).get(id);
  const source = sourceOf(read, ref);
  const entry = rec ? read.store.disabled.find((m) => m.disabledId === id) : undefined;
  if (entry && (entry.managed === ref || (entry.managed === undefined && !live(here)))) {
    return { name, ref, row: here?.state === "disabled" ? here : undefined, stored: entry, source };
  }
  const owner = here && "ref" in here.owner ? here.owner.ref : undefined;
  const mine = rec ? here !== undefined && here.state !== "disabled" && (owner === undefined || owner === ref) : live(here) && here.owner.kind === "yours";
  return { name, ref, row: mine ? here : undefined, stored: undefined, source };
}

/** A skill by row id (on disk or disabled) or by ref (offered, or in its source's cached listing at the pin). Throws when there is none. */
export function find(read: StackRead, idOrRef: string): Found {
  if (DISABLED_ID.test(idOrRef)) {
    const row = byId(read).get(idOrRef);
    if (!row) throw new Error(`no skill with id ${idOrRef} (hashstack skills lists them)`);
    const stored = row.state === "disabled" ? read.store.disabled.find((m) => m.disabledId === row.id) : undefined;
    const recorded = Object.entries(read.installRecord).find(([r, rec]) => idOf(slotKey(rec, splitRef(r).name)) === row.id)?.[0];
    const ref = "ref" in row.owner ? row.owner.ref : stored?.managed ?? recorded ?? null;
    return { name: row.name, ref, row, stored, source: ref ? sourceOf(read, ref) : undefined };
  }
  const hit = offerOf(allSources(read.manifest, read.connectors), idOrRef);
  if (!hit || !SKILL_NAME.test(hit.name)) throw new Error(`${idOrRef} is neither a skill id nor a ref hashstack offers (ids come from hashstack skills; refs look like anthropic-skills:frontend-design)`);
  const { source } = splitRef(idOrRef);
  if (!hit.offer && !Object.hasOwn(read.installRecord, idOrRef) && !listingOf(read, hit.source)?.some((l) => l.name === hit.name)) {
    throw new Error(`${idOrRef} isn't offered, and isn't in ${source}'s listing at its pin (\`hashstack sources ${source} --all\` fetches it)`);
  }
  return findRef(read, idOrRef);
}

/** Where a card skill stands on disk. */
export function cardState(read: StackRead, f: Found): SkillState {
  if (f.stored) return "disabled";
  if (!live(f.row)) return "notInstalled";
  return f.ref && Object.hasOwn(read.installRecord, f.ref) ? "enabled" : "outsideHashstack";
}

// ---------------------------------------------------------------- the description and token rules

const listings = new WeakMap<StackRead, Map<string, Listed[] | undefined>>();
/** A source's cached listing at its pin, read once per StackRead; never fetches. */
export function listingOf(read: StackRead, s: SkillsCliSource): Listed[] | undefined {
  const memo = listings.get(read) ?? new Map<string, Listed[] | undefined>();
  listings.set(read, memo);
  const key = summaryKey(s.repo, s.ref);
  if (!memo.has(key)) memo.set(key, cached(read.place.home, s.repo, s.ref));
  return memo.get(key);
}
const listed = (read: StackRead, f: Found) => (f.source ? listingOf(read, f.source.source)?.find((l) => l.name === f.name) : undefined);

/** The disabled copy's SKILL.md, when the store still has it. */
function storedText(read: StackRead, f: Found): string | undefined {
  if (!f.stored) return undefined;
  try { return readFileSync(storedSkillMd(read.place.home, f.stored), "utf8"); } catch { return undefined; }
}

/** A skill's own description: the frontmatter on disk, of its disabled copy or of its cached SKILL.md at the pin, else the cached listing at the pin. */
export function own(read: StackRead, f: Found): Pick<SkillDescription, "own" | "ownFrom"> {
  if (live(f.row) && f.row.description) return { own: f.row.description, ownFrom: "disk" };
  for (const [from, text] of [["disabled", storedText(read, f)], ["cache", cachedText(read, f)]] as const) {
    const fm = text === undefined ? undefined : frontmatter(text).description;
    if (fm) return { own: fm, ownFrom: from };
  }
  const l = listed(read, f);
  return l?.description ? { own: l.description, ownFrom: "listing" } : { own: null, ownFrom: null };
}

/** Exact from SKILL.md frontmatter on disk, disabled or cached; else about the size of the listing's name and description lines; else null. */
export function tokensFor(read: StackRead, f: Found): Tokens {
  if (live(f.row)) return { value: f.row.tokens, exact: true };
  const text = storedText(read, f) ?? cachedText(read, f);
  if (text !== undefined) return { value: tokensOf(Buffer.byteLength(frontmatter(text).block, "utf8")), exact: true };
  const l = listed(read, f);
  return l ? { value: tokensOf(Buffer.byteLength(`name: ${l.name}\ndescription: ${l.description}`, "utf8")), exact: false } : null;
}

/** Several skills' tokens together: null when any has no figure, exact only when all are. */
export const sumTokens = (all: Tokens[]): Tokens =>
  all.some((t) => t === null) ? null : { value: all.reduce((n, t) => n + t!.value, 0), exact: all.every((t) => t!.exact) };

/** The curated summary for this skill at its source's pin; a summary keyed to another commit is never shown. */
export const summaryOf = (read: StackRead, f: Found): string | null =>
  (f.source && read.summaries[summaryKey(f.source.source.repo, f.source.source.ref)]?.[f.name]) || null;

/** The newest preset check whose commits hold this source at its pin now. */
function checkedAt(manifest: Manifest, sourceId: string, pin: string): string | null {
  const dates = Object.values(manifest.categories).flatMap((c) => Object.values(c.presets)).flatMap((p) => (p.check?.commits[sourceId] === pin ? [p.check.date] : []));
  return dates.sort().at(-1) ?? null;
}

/** Whether `stack manage` would take this row: your own skill, where its lockfile entry names an offer and a commit. */
function manageable(read: StackRead, r: SkillRow): boolean {
  if (!r.tracked) return false;
  try { return Boolean(offerInLock(read.place, read.manifest, r.dir)); } catch { return false; }
}

/** What the details view may offer; each action's dry run still refuses what doesn't apply. */
function actionsOf(read: StackRead, f: Found): ActionId[] {
  const r = f.row;
  if (f.stored || r?.state === "disabled") return ["changes-apply", "skill-remove"];
  if (!r) return f.ref ? ["changes-apply"] : [];
  if (r.state === "missing") return ["skill-remove"];
  const plugin = r.owner.kind === "plugin";
  return ["changes-apply", ...(plugin ? [] : (["skill-remove"] as const)), ...(plugin || r.updateAvailable || r.tracked ? (["skill-update"] as const) : []), ...(manageable(read, r) ? (["stack-manage"] as const) : [])];
}

type SimilarEntry = { ref: SkillRef | null; id: string | null; name: string; description: string };
type SimilarIndex = { items: SimilarEntry[]; byRef: Map<SkillRef, Similar[]>; byId: Map<string, Similar[]> };
const similarities = new WeakMap<StackRead, SimilarIndex>();

/**
 * Every offered or picked skill (using its known description from disk, disabled
 * store, cache or cached listing) plus every other skill on disk, judged once
 * per read by `similarPairs` in src/inventory.ts.
 */
function similarIndex(read: StackRead): SimilarIndex {
  const cachedIndex = similarities.get(read);
  if (cachedIndex) return cachedIndex;
  const refs = new Set<SkillRef>();
  for (const [sid, s] of Object.entries(allSources(read.manifest, read.connectors))) {
    if (s.kind === "skills-cli") for (const o of s.offer) refs.add(refOf(sid, o.name));
  }
  for (const [id, c] of Object.entries(read.manifest.categories)) {
    for (const ref of picksOf(read.cfg.categories[id], c)) refs.add(ref);
  }
  const items: SimilarEntry[] = [];
  const covered = new Set<string>();
  for (const ref of refs) {
    const f = findRef(read, ref);
    const id = f.row?.id ?? f.stored?.disabledId ?? null;
    if (id) covered.add(id);
    items.push({ ref, id, name: f.name, description: own(read, f).own ?? "" });
  }
  for (const r of read.rows()) {
    if (r.where.scope !== "global" || covered.has(r.id)) continue;
    items.push({ ref: "ref" in r.owner ? r.owner.ref : null, id: r.id, name: r.name, description: r.description });
  }
  const byRef = new Map<SkillRef, Similar[]>();
  const byId = new Map<string, Similar[]>();
  const record = (from: SimilarEntry, to: SimilarEntry) => {
    const hit: Similar = { ref: to.ref, id: to.id, name: to.name };
    if (from.ref) byRef.set(from.ref, [...(byRef.get(from.ref) ?? []), hit]);
    if (from.id) byId.set(from.id, [...(byId.get(from.id) ?? []), hit]);
  };
  for (const [a, b] of similarPairs(items)) {
    record(a, b);
    record(b, a);
  }
  const index = { items, byRef, byId };
  similarities.set(read, index);
  return index;
}

/** Skills whose descriptions say nearly the same thing as `f`, on disk or before install. */
export function similarFor(read: StackRead, f: Found): Similar[] {
  if (f.row && f.row.where.scope !== "global") return f.row.similar;
  const index = similarIndex(read);
  if (f.ref && index.byRef.has(f.ref)) return index.byRef.get(f.ref)!;
  const id = f.row?.id ?? f.stored?.disabledId ?? null;
  if (id && index.byId.has(id)) return index.byId.get(id)!;
  // An unpicked show-all ref not in the index: judge it against the same pool.
  if (f.ref && !index.items.some((x) => x.ref === f.ref)) {
    const extra: SimilarEntry = { ref: f.ref, id, name: f.name, description: own(read, f).own ?? "" };
    return similarPairs([...index.items, extra]).flatMap(([a, b]) => (a === extra ? [{ ref: b.ref, id: b.id, name: b.name }] : b === extra ? [{ ref: a.ref, id: a.id, name: a.name }] : []));
  }
  return [];
}

/** Everything the details view shows about a skill, from disk and the caches; never fetches. */
export function describe(read: StackRead, idOrRef: string): SkillDescription {
  const f = find(read, idOrRef);
  const s = f.source;
  const id = f.row?.id ?? f.stored?.disabledId ?? null;
  const state = f.row?.state ?? (f.stored ? "disabled" : "notInstalled");
  const { toggle } = switchOf(read, { id, ref: f.ref, state });
  return {
    name: f.name,
    ref: f.ref,
    id,
    state,
    ...own(read, f),
    summary: summaryOf(read, f),
    tokens: tokensFor(read, f),
    licence: s ? s.offer?.licence ?? s.source.licence : null,
    credit: s ? s.offer?.credit ?? s.source.credit : null,
    testedVersion: s ? { repo: s.source.repo, commit: s.source.ref, checked: checkedAt(read.manifest, s.id, s.source.ref) } : null,
    readers: (f.row?.readers ?? []).map((r) => ({ ...r, label: WORDS.agent[r.agent] })),
    similar: similarFor(read, f),
    actions: actionsOf(read, f).filter((a) => a !== "changes-apply" || toggle.length > 0),
    toggle,
  };
}

// ---------------------------------------------------------------- the text

const cacheRoot = (home: string) => join(home, ".cache", "hashstack");
const pinned = (s: SkillsCliSource) => {
  if (!REPO.test(s.repo) || !COMMIT.test(s.ref)) throw new Error(`not a pinned GitHub source: ${s.repo}@${s.ref}`);
  return `${s.repo.replace("/", "__")}@${s.ref}`;
};
/** `skill-md/<owner>__<repo>@<sha>/<name>.md`, the name percent-encoded (`::` can't be in a Windows file name). */
const textPath = (home: string, s: SkillsCliSource, name: string) => join(cacheRoot(home), "skill-md", pinned(s), `${encodeURIComponent(name)}.md`);
const treePath = (home: string, s: SkillsCliSource) => join(cacheRoot(home), "trees", `${pinned(s)}.json`);

function cachedText(read: StackRead, f: Found): string | undefined {
  if (!f.source || !SKILL_NAME.test(f.name)) return undefined;
  try { return readFileSync(textPath(read.place.home, f.source.source, f.name), "utf8"); } catch { return undefined; }
}

/** `text` cut at TEXT_LIMIT bytes, without leaving half a character. */
function cut(buf: Buffer, bytes: number, name: string, from: SkillText["from"]): SkillText {
  const truncated = bytes > TEXT_LIMIT;
  const kept = truncated ? buf.subarray(0, TEXT_LIMIT) : buf;
  return { name, text: truncated ? kept.toString("utf8").replace(/\uFFFD$/, "") : kept.toString("utf8"), from, bytes, truncated };
}

/** A SKILL.md file, read up to TEXT_LIMIT bytes. */
function readFile(path: string, name: string, from: SkillText["from"]): SkillText {
  const fd = openSync(path, "r");
  try {
    const bytes = fstatSync(fd).size;
    const buf = Buffer.alloc(Math.min(bytes, TEXT_LIMIT + 1));
    return cut(buf.subarray(0, readSync(fd, buf, 0, buf.length, 0)), bytes, name, from);
  } finally {
    closeSync(fd);
  }
}

/** Why there is no text: one fixed sentence per cause, never an error's own words. */
const say = {
  broken: "Its link is broken, so there is no SKILL.md to read.",
  storeMissing: "Its disabled copy is missing from hashstack's store.",
  noSource: "It doesn't come from a source hashstack can read at a tested version.",
  offline: (repo: string) => `Couldn't reach GitHub to read its SKILL.md from ${repo} at the tested version.`,
  status: (repo: string, status: number) => `GitHub answered ${status} for its SKILL.md in ${repo} at the tested version.`,
  notFound: (repo: string) => `Couldn't find its SKILL.md in ${repo} at the tested version.`,
  treeCut: (repo: string) => `GitHub's list of ${repo}'s files at the tested version was cut short, so its SKILL.md can't be found.`,
  twoCopies: (repo: string, n: number) => `${repo} has ${n} different SKILL.md files for this skill at the tested version; which one installs is the skills CLI's call, so it can be read once installed.`,
};
type Unavailable = { unavailable: string };

/** One fetch; a failure to connect, or an answer that isn't 200, is a fixed sentence. */
async function get(fetch: Fetcher, url: string, repo: string): Promise<string | Unavailable> {
  let res;
  try { res = await fetch(url); } catch { return { unavailable: say.offline(repo) }; }
  return res.status === 200 ? res.text : { unavailable: say.status(repo, res.status) };
}

/** The tree's SKILL.md paths → blob sha, fetched once per repo@commit and cached. */
async function treeOf(home: string, s: SkillsCliSource, fetch: Fetcher): Promise<Record<string, string> | Unavailable> {
  const path = treePath(home, s);
  if (existsSync(path)) {
    try { return JSON.parse(readFileSync(path, "utf8")); } catch {} // unreadable: fetched again
  }
  const got = await get(fetch, treeUrl(s.repo, s.ref), s.repo);
  if (typeof got !== "string") return got;
  let tree: { truncated?: boolean; tree?: { path?: unknown; type?: unknown; sha?: unknown }[] };
  try { tree = JSON.parse(got); } catch { return { unavailable: say.notFound(s.repo) }; }
  if (tree.truncated || !Array.isArray(tree.tree)) return { unavailable: tree.truncated ? say.treeCut(s.repo) : say.notFound(s.repo) };
  const paths: Record<string, string> = {};
  for (const e of tree.tree) if (e.type === "blob" && typeof e.path === "string" && typeof e.sha === "string" && SKILL_PATH.test(e.path)) paths[e.path] = e.sha;
  writeJson(path, paths);
  return paths;
}

/**
 * A non-curated skill's SKILL.md at the pin: the tree's SKILL.md files in a
 * folder named like the skill, each kept when its frontmatter names the
 * skill. Copies with one blob sha are one text; copies that differ are
 * unavailable, since which one installs is the skills CLI's call (B05a1-1).
 */
async function findInTree(home: string, s: SkillsCliSource, name: string, fetch: Fetcher): Promise<string | Unavailable> {
  const paths = await treeOf(home, s, fetch);
  if ("unavailable" in paths) return paths as Unavailable; // no tree key is "unavailable": every one ends in SKILL.md
  const folders = new Set([folderOf(name), folderOf(name.split("::").at(-1)!)]);
  const bySha = new Map<string, string>();
  for (const [p, sha] of Object.entries(paths as Record<string, string>)) if (folders.has(folderOf(basename(dirname(p)))) && !bySha.has(sha)) bySha.set(sha, p);
  const matches: string[] = [];
  for (const p of bySha.values()) {
    const got = await get(fetch, rawUrl(s.repo, s.ref, p), s.repo);
    if (typeof got !== "string") return got;
    if (frontmatter(got).name === name) matches.push(got);
  }
  if (matches.length > 1) return { unavailable: say.twoCopies(s.repo, matches.length) };
  return matches[0] ?? { unavailable: say.notFound(s.repo) };
}

/**
 * A skill's SKILL.md as plain text: from disk, from the disabled store,
 * from the cache, or fetched at the pin (by the offer's `path`, else through
 * the tree) and cached. A text over TEXT_LIMIT is served cut and not cached.
 */
export async function text(read: StackRead, idOrRef: string, fetch: Fetcher): Promise<SkillText | Unavailable> {
  const f = find(read, idOrRef);
  const { home } = read.place;
  if (f.row?.state === "missing") return { unavailable: say.broken };
  if (live(f.row)) return readFile(join(f.row.where.path, "SKILL.md"), f.name, "disk");
  if (f.stored) {
    try { return readFile(storedSkillMd(home, f.stored), f.name, "disabled"); } catch { return { unavailable: say.storeMissing }; }
  }
  const s = f.source?.source;
  if (!s || !SKILL_NAME.test(f.name)) return { unavailable: say.noSource };
  const have = cachedText(read, f);
  if (have !== undefined) {
    const buf = Buffer.from(have, "utf8");
    return cut(buf, buf.length, f.name, "cache");
  }
  const got = f.source!.offer ? await get(fetch, rawUrl(s.repo, s.ref, f.source!.offer.path), s.repo) : await findInTree(home, s, f.name, fetch);
  if (typeof got !== "string") return got;
  const buf = Buffer.from(got, "utf8");
  if (buf.length <= TEXT_LIMIT) writeText(textPath(home, s, f.name), got);
  return cut(buf, buf.length, f.name, "fetched");
}
