// What the panel knows about hashstack: the shape of `status --json` and
// `agents --json`, the local API, and the helpers that read them.
// The panel never changes anything by itself; it asks the server to run CLI commands.

export type Install = {
  kind: "skills-cli" | "claude-plugin" | "manual"
  source: string
  ref?: string
  credit: string
  note?: string
  skills: { name: string; present: boolean; bytes: number }[]
}
export type Item = {
  name: string
  title: string
  description: string
  question: string
  on: boolean
  comingSoon?: boolean
  installs: Install[]
}
export type Kind = "bundle" | "connector"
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
    profiles: { active: string | null; list: { name: string; agents: string[] }[] }
    backups: { id: string; files: number }[]
  }
  bundles: Item[]
  connectors: Item[]
  skills: { name: string; bytes: number }[]
  core: { bytes: number; overlayBytes: number }
  deploy: Target[]
  deployRules: { looksSecret: string; name: string; secretKey: string; refs: { pattern: string }[] }
  setup: { done: boolean }
}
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

export const tokens = (bytes: number) => Math.round(bytes / 4)
export const fmt = (n: number) => n.toLocaleString("en")
export const stripAnsi = (s: string) => s.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "")
export const short = (ref?: string) => (ref ? ref.slice(0, 7) : null)
export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`

export type Layer = {
  label: string
  kind: "core" | "overlay" | "bundle" | "connector" | "own"
  bytes: number
  count: number | null
  target?: string | null
}

/** Group always-on bytes by who put them there: core, overlay, each bundle or connector, or you. */
export function layers(s: State): Layer[] {
  const owner = new Map<string, { kind: Kind; name: string; title: string }>()
  for (const [list, kind] of [[s.bundles, "bundle"], [s.connectors, "connector"]] as const) {
    for (const b of list) for (const e of b.installs) for (const sk of e.skills) owner.set(sk.name, { kind, name: b.name, title: b.title })
  }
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
