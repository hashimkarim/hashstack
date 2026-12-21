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

/** The hub's copy of an item: its version counts accepted edits, from 1. */
export type HubItem = { version: number; hash: string };
export type Hub = Record<string, HubItem>;

export type EditResult =
  | { result: "accepted"; version: number }
  /** The hub already holds this body: nothing to record, and no clash. */
  | { result: "same"; version: number }
  /** The hub moved on since `base`: both are kept, and a person picks one (D5). */
  | { result: "clash"; theirs: HubItem; mine: { base: number; hash: string } };

/** An edit to item `id` whose body hashes to `hash`, made from the hub's version `base` (0: never synced). */
export function edit(id: string, hash: string, base: number, hub: Hub): EditResult {
  const cur = hub[id];
  if (!cur) return { result: "accepted", version: 1 };
  if (cur.hash === hash) return { result: "same", version: cur.version };
  if (cur.version === base) return { result: "accepted", version: base + 1 };
  return { result: "clash", theirs: cur, mine: { base, hash } };
}

/** Which ways a computer follows an item. Following nothing is the default (no entry). */
export type Follow = { receive: boolean; send: boolean };
/** A computer's record of an item: the hub version and hash it last synced, and the hash it holds now. */
export type Local = { version: number; synced: string; hash: string };

/** A change waiting for a yes. `clash`: this computer changed the item too since it last synced. */
export type Change = { id: string; from: number; to: number; hash: string; kind: "update" | "clash" };

/** What a computer would receive: items it follows with `receive`, where the hub is newer and holds another body. */
export function pending(followed: Record<string, Follow>, hub: Hub, local: Record<string, Local>): Change[] {
  return Object.keys(followed).sort(byId).flatMap((id): Change[] => {
    const h = hub[id], l = local[id];
    if (!followed[id].receive || !h || h.version <= (l?.version ?? 0) || h.hash === l?.hash) return [];
    return [{ id, from: l?.version ?? 0, to: h.version, hash: h.hash, kind: !l || l.hash === l.synced ? "update" : "clash" }];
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

/** The grant a join gets: what it asked for, cut down to what its code allows. Scopes only shrink. */
export function grantOf(asked: string[], codeLimit: string[]): Scope[] {
  const a = checked(asked), c = checked(codeLimit);
  return SCOPES.filter((s) => a.includes(s) && c.includes(s));
}
