/**
 * Device sync's model (specs/device-sync/slices/02-sync-model.md): what an
 * item, a version, a clash, a follow and a grant are. Pure, with no I/O, so
 * this and rust/src/sync/model.rs are held to the same vectors
 * (tests/fixtures/sync/vectors.json).
 */
import { createHash } from "node:crypto";
import { canonical } from "./store.ts";

/** Rule text by file, without hashstack's own lines (the reader strips them: they name this computer's paths). */
export type Rules = { personal?: string; claude?: string; codex?: string; gemini?: string };

/**
 * What a computer holds that can sync. Only the fields that sync are here, so
 * what never syncs (D8: project folders, backups, install records, the
 * disabled store, Claude's settings, sign-in files) can't reach an item.
 */
export type HomeState = {
  stack: { categories: Record<string, unknown>; connected: string[]; disabled: string[]; plugins: Record<string, boolean> };
  rules: Rules;
  profiles: Record<string, { stack: unknown; rules: Rules }>;
  /** Deploy targets: secret references, never values (D7). */
  deploy: Record<string, unknown>;
};

/** `stack`, `rules`, `profile:<name>` or `deploy:<name>`, with its body as canonical JSON and that text's sha256. */
export type Item = { id: string; canonical: string; hash: string };

const item = (id: string, body: unknown): Item => {
  const text = canonical(body);
  return { id, canonical: text, hash: createHash("sha256").update(text).digest("hex") };
};

const byId = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
/** Stack choices with `connected` and `disabled` sorted: they are sets, so the order they were saved in doesn't change the hash. */
function stackBody(stack: unknown): unknown {
  if (typeof stack !== "object" || stack === null || Array.isArray(stack)) return stack;
  const s = { ...(stack as Record<string, unknown>) };
  for (const k of ["connected", "disabled"]) if (Array.isArray(s[k])) s[k] = [...(s[k] as string[])].sort(byId);
  return s;
}

/** Every item a computer holds, sorted by id. */
export function itemsOf(s: HomeState): Item[] {
  return [
    item("stack", stackBody(s.stack)),
    item("rules", s.rules),
    ...Object.entries(s.profiles).map(([name, p]) => item(`profile:${name}`, { rules: p.rules, stack: stackBody(p.stack) })),
    ...Object.entries(s.deploy).map(([name, t]) => item(`deploy:${name}`, t)),
  ].sort((a, b) => byId(a.id, b.id));
}

/**
 * How many edits each computer (by its random ID) has made to an item. No
 * computer hands out numbers, so two computers can compare what they hold
 * with or without the hub (D9). A computer with no entry has made none.
 */
export type Version = Record<string, number>;
/** A copy of an item, on the hub or on any computer. */
export type Copy = { version: Version; hash: string };

const covers = (a: Version, b: Version): boolean => Object.keys(b).every((d) => (a[d] ?? 0) >= b[d]);
const join = (a: Version, b: Version): Version => {
  const out = { ...a };
  for (const d of Object.keys(b)) out[d] = Math.max(out[d] ?? 0, b[d]);
  return out;
};
const bump = (v: Version, device: string): Version => ({ ...v, [device]: (v[device] ?? 0) + 1 });

export type Meeting =
  /** The other copy was made from this one: take it. */
  | { result: "take"; copy: Copy }
  /** This copy already includes the other one. */
  | { result: "keep"; copy: Copy }
  /** Both hold the same body: no clash, and the edits of both count as seen. */
  | { result: "same"; copy: Copy }
  /** Each has an edit the other hasn't seen: both are kept, and a person picks one (D5). */
  | { result: "clash"; mine: Copy; theirs: Copy };

/** What happens when a computer (or the hub) holding `mine` is shown `theirs`. */
export function meet(mine: Copy | undefined, theirs: Copy): Meeting {
  if (!mine) return { result: "take", copy: theirs };
  if (mine.hash === theirs.hash) return { result: "same", copy: { version: join(mine.version, theirs.version), hash: mine.hash } };
  const newer = covers(theirs.version, mine.version), older = covers(mine.version, theirs.version);
  // Equal versions with different bodies can't come from honest counting, so a person looks at them too.
  if (newer === older) return { result: "clash", mine, theirs };
  return newer ? { result: "take", copy: theirs } : { result: "keep", copy: mine };
}

/** The copy that ends a clash: the picked body, as an edit by `device` made after both. */
export const pick = (a: Copy, b: Copy, hash: string, device: string): Copy => ({ version: bump(join(a.version, b.version), device), hash });

/** Which ways a computer follows an item. Following nothing is the default (no entry). */
export type Follow = { receive: boolean; send: boolean };
/** A computer's record of an item: the version it last recorded, that version's hash, and the hash it holds now. */
export type Local = { version: Version; recorded: string; hash: string };

/** The copy a computer holds: one edit after its record if the item changed since. Record it before sending it. */
export const copyOf = (l: Local, device: string): Copy => ({ version: l.hash === l.recorded ? l.version : bump(l.version, device), hash: l.hash });

/** A change waiting for a yes. `clash`: this computer changed the item too. */
export type Change = { id: string; copy: Copy; kind: "update" | "clash" };

/** What `device` would receive from another computer's copies: items it follows with `receive` that it hasn't got. */
export function pending(device: string, followed: Record<string, Follow>, theirs: Record<string, Copy>, local: Record<string, Local>): Change[] {
  return Object.keys(followed).sort(byId).flatMap((id): Change[] => {
    if (!followed[id].receive || !theirs[id]) return [];
    const { result } = meet(local[id] && copyOf(local[id], device), theirs[id]);
    return result === "take" || result === "clash" ? [{ id, copy: theirs[id], kind: result === "take" ? "update" : "clash" }] : [];
  });
}

/** What a computer may do (D11). `manage`: change what others follow and send them changes. */
export const SCOPES = ["receive", "send", "manage"] as const;
export type Scope = (typeof SCOPES)[number];

const checked = (list: string[]): Scope[] => {
  for (const s of list) if (!(SCOPES as readonly string[]).includes(s)) throw new Error(`not a scope: ${JSON.stringify(s)} (scopes: ${SCOPES.join(", ")})`);
  return list as Scope[];
};

/** Whether a grant allows an action; each action needs the scope of its name. */
export const allowed = (grant: string[], action: Scope): boolean => checked(grant).includes(action);

/** What is granted, at pairing or when more is asked for later: what was asked, cut down to what the approver allows (D12). */
export function grantOf(asked: string[], limit: string[]): Scope[] {
  const a = checked(asked), c = checked(limit);
  return SCOPES.filter((s) => a.includes(s) && c.includes(s));
}
