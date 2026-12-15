// What the panel knows about hashstack: the shape of `status --json` and
// `agents --json`, the local API, and the helpers that read them.
// The panel never changes anything by itself; it asks the server to run CLI commands.

import type { Choice, Mode } from "../../../src/selection.ts"

export type Requirement = { label: string; docs?: string }
export type SkillState = "installed" | "parked" | "unmanaged" | "absent"
/** `curated: false`: a current pick from the source's whole listing (show everything upstream). */
export type CardSkill = { ref: string; name: string; dir: string; licence: string; credit: string; state: SkillState; curated: boolean }
/** A source as `status --json` serves it: credit, licence, needs, and each offered skill with where it stands. */
export type CardSource =
  | { id: string; kind: "skills-cli"; repo: string; ref: string; licence: string; credit: string; requires: Requirement[]; skills: CardSkill[] }
  | { id: string; kind: "manual"; url: string; note: string; credit: string; licence: string | null; requires: Requirement[] }
export type Preset = {
  id: string
  title: string
  recommended: boolean
  picks: string[]
  manual: string[]
  check: { date: string; note: string } | null
}
export type Category = {
  id: string
  title: string
  description: string
  question: string
  comingSoon: boolean
  choice: Choice
  mode: Mode
  picks: string[]
  manual: string[]
  presets: Preset[]
  sources: CardSource[]
  listed: { title: string; note: string; url: string }[]
  /** Skills in this card that install into one folder: ticking one unticks the other. */
  pairs: { refs: string[]; why: string }[]
}
/** `names`: an install's skills; `enabled`: what a plugin step switches it to. */
export type Op = { op: "install" | "park" | "unpark" | "swap" | "plugin" | "manual"; names?: string[]; enabled?: boolean }
/** What `--dry-run --json` prints: the steps, each described, and what to know first. */
export type Preview = { ops: Op[]; lines: string[]; warnings: string[]; notices: string[] }
export type Connector = { name: string; title: string; description: string; question: string; on: boolean; source: CardSource }
export type Target = {
  name: string
  kind?: string
  host?: string
  user?: string
  port?: string | number
  url?: string
  notes?: string
  secrets: { key: string; ref: string }[]
}
export type State = {
  agents: { name: string; found: boolean; rules: "wired" | "not wired" | "missing" | "project-level" }[]
  rules: {
    files: { agent: string; path: string; exists: boolean; own: boolean }[]
    /** `examples`: shipped profiles not created yet; switching to one creates it. */
    profiles: { active: string | null; list: { name: string; agents: string[] }[]; examples: string[] }
    backups: { id: string; files: number }[]
  }
  stack: { categories: Category[]; conflicts: { refs: string[]; why: string }[]; plan: Preview; notices: string[] }
  connectors: Connector[]
  skills: { name: string; bytes: number }[]
  core: { bytes: number; overlayBytes: number }
  deploy: Target[]
  deployRules: { looksSecret: string; name: string; secretKey: string; refs: { pattern: string }[] }
  setup: { done: boolean }
  home: string
  /** Project folders whose skills are listed too. */
  projects: string[]
  /** Deleted skills, kept as backups. */
  deleted: { id: string; origin: string; deletedAt: string }[]
}
/** One row of `hashstack skills --json` (specs/stack/data.md, SkillRow). */
export type SkillRow = {
  id: string
  name: string
  dir: string
  description: string
  tokens: number
  where: { scope: "global" | { project: string }; root: string; path: string; link?: string }
  owner:
    | { kind: "category"; category: string; ref: string }
    | { kind: "connector"; connector: string }
    | { kind: "plugin"; plugin: string }
    | { kind: "managed-unselected"; ref: string }
    | { kind: "yours" }
  readers: { agent: string; confidence: "documented" | "probed" | "unconfirmed" }[]
  state: "active" | "parked" | "drifted" | "modified" | "missing"
  duplicates: string[]
  near: { id: string; score: number }[]
  /** Why park would refuse it; set only for plugin skills. */
  parkRefused?: string
  /** Why delete would refuse it: a category picks it, or a connected connector brings it. */
  deleteRefused?: string
  /** What Update runs, when it would change something: to the pin, through skills update, or through claude plugin update. */
  update: "pin" | "unpinned" | "plugin" | null
  /** A skill hashstack installed whose recorded commit isn't its source's pin now. */
  behind?: { have: string; pin: string }
  /** Your own skill whose skills-lockfile entry names a source: `skills update` can move it, unpinned. */
  tracked?: { source: string }
}
export type PluginListed = { id: string; version: string; enabled: boolean | "unknown"; parkRefused?: string }
export type CatalogAgent = {
  id: string
  label: string
  blurb: string
  featured: boolean
  installed: boolean
  signedIn: boolean | null
  signIn?: string
  install?: string
  docs: string
  rules?: string
}

export const AGENT_NAMES: Record<string, string> = {
  claude: "Claude Code",
  codex: "Codex",
  gemini: "Gemini / Antigravity",
  cursor: "Cursor",
}
export const RULES_TEXT: Record<string, string> = {
  wired: "Rules wired",
  "not wired": "Rules not wired",
  missing: "No rules file",
  "project-level": "Project rules only",
}
export const rulesOk = (rules: string) => rules === "wired" || rules === "project-level"
/** Gemini's rules are read by Antigravity too; its logo is Antigravity's. */
export const logoId = (agent: string) => (agent === "gemini" ? "agy" : agent)

// The token arrives in the URL fragment once; keep it for reloads, then hide it.
const fromHash = new URLSearchParams(location.hash.slice(1)).get("t")
if (fromHash) {
  sessionStorage.setItem("hashstack-token", fromHash)
  history.replaceState(null, "", location.pathname)
}
export const TOKEN = sessionStorage.getItem("hashstack-token")

export async function api(path: string, init: RequestInit = {}) {
  const res = await fetch(path, { ...init, headers: { ...init.headers, "x-hashstack-token": TOKEN ?? "" } })
  if (!res.ok) throw new Error((await res.text()).trim() || `HTTP ${res.status}`)
  return res
}

export type StreamEvent = { command?: string; out?: string; exit?: number }

/** Run one CLI action through the server, reporting each NDJSON line as it arrives. Resolves to the exit code. */
export async function streamAction(body: Record<string, unknown>, on: (e: StreamEvent) => void): Promise<number> {
  const res = await api("/api/action", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  })
  const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader()
  let buf = ""
  let exit = 1
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    buf += value
    let nl
    while ((nl = buf.indexOf("\n")) >= 0) {
      const msg = JSON.parse(buf.slice(0, nl)) as StreamEvent
      buf = buf.slice(nl + 1)
      if (msg.exit != null) exit = msg.exit
      on(msg)
    }
  }
  return exit
}

/** The steps an action would take, from the CLI's own dry run; nothing is saved or changed. */
export async function previewAction(body: Record<string, unknown>): Promise<Preview> {
  const res = await api("/api/preview", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })
  return (await res.json()) as Preview
}

/** A source's whole listing at its pin (`sources <id> --all --json`). */
export type Listing = {
  id: string
  repo: string
  ref: string
  state: "curated" | "cached" | "failed" | "empty"
  error?: string
  skills: { name: string; dir: string; description: string; curated: boolean }[]
}
export const upstream = async (source: string) => (await (await api(`/api/upstream?source=${encodeURIComponent(source)}`)).json()) as Listing

/** A category's presets side by side (`compare <category> --json`). */
export type Compared = {
  category: string
  current: Mode
  presets: {
    id: string
    title: string
    recommended: boolean
    skills: { ref: string; name: string; licence: string; credit: string; tokens: number | null }[]
    count: number
    tokens: { known: number; unknown: number }
    requires: Requirement[]
    manual: string[]
    check: { date: string; commits: Record<string, string>; note: string } | null
    conflicts: { refs: string[]; why: string }[]
  }[]
  listed: { title: string; note: string; url: string }[]
}
export const compare = async (category: string) => (await (await api(`/api/compare?category=${encodeURIComponent(category)}`)).json()) as Compared


export const tokens = (bytes: number) => Math.round(bytes / 4)
export const fmt = (n: number) => n.toLocaleString("en")
export const stripAnsi = (s: string) => s.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "")
export const short = (ref?: string) => (ref ? ref.slice(0, 7) : null)
export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`
/** `~/…` for a path under home, for display. */
export const tilde = (home: string, p: string) => (p === home || p.startsWith(home + "/") || p.startsWith(home + "\\") ? "~" + p.slice(home.length) : p)

export type Layer = {
  label: string
  kind: "core" | "overlay" | "category" | "connector" | "own"
  bytes: number
  count: number | null
  target?: string | null
}

/** Group always-on bytes by who put them there: core, overlay, each category or connector, or you. */
export function layers(s: State): Layer[] {
  // Keyed by installed folder: the token bill counts folders.
  const owner = new Map<string, { kind: "category" | "connector"; name: string; title: string }>()
  for (const c of s.stack.categories)
    for (const src of c.sources)
      if (src.kind === "skills-cli")
        for (const sk of src.skills) if (c.picks.includes(sk.ref) && sk.state === "installed") owner.set(sk.dir, { kind: "category", name: c.id, title: c.title })
  for (const c of s.connectors)
    if (c.on && c.source.kind === "skills-cli") for (const sk of c.source.skills) owner.set(sk.dir, { kind: "connector", name: c.name, title: c.title })
  const groups = new Map<string, Layer>()
  const add = (key: string, label: string, kind: Layer["kind"], bytes: number, target: string | null) => {
    const g = groups.get(key) ?? { label, kind, bytes: 0, count: 0, target }
    g.bytes += bytes
    g.count = (g.count ?? 0) + 1
    groups.set(key, g)
  }
  for (const sk of s.skills) {
    const o = owner.get(sk.name)
    if (o) add(`${o.kind}:${o.name}`, o.title, o.kind, sk.bytes, `${o.kind}-${o.name}`)
    else add("own", "Your own skills", "own", sk.bytes, null)
  }
  const out: Layer[] = [{ label: "Core rules", kind: "core", bytes: s.core.bytes, count: null }]
  if (s.core.overlayBytes) out.push({ label: "Your overlay", kind: "overlay", bytes: s.core.overlayBytes, count: null })
  return out.concat([...groups.values()].sort((a, b) => b.bytes - a.bytes))
}

export const SOURCES = [
  { id: "env", label: "Env variable", long: "environment variable", placeholder: "DEPLOY_TOKEN" },
  { id: "gh", label: "GitHub secret", long: "GitHub Actions secret", placeholder: "DEPLOY_KEY" },
  { id: "keychain", label: "Keychain", long: "OS keychain", placeholder: "service/account" },
  { id: "file", label: "Key file", long: "key file", placeholder: "~/.ssh/id_ed25519" },
] as const
export const sourceLabel = (ref: string) => SOURCES.find((x) => ref.startsWith(`${x.id}:`))?.long ?? "reference"

export const PROFILE_RE = /^[a-z0-9][a-z0-9-]{0,39}$/
