// What the panel knows about hashstack: the local API and the helpers that
// read it. The shapes it serves are the CLI's own (src/contract.ts).
// The panel never changes anything by itself; it asks the server to run CLI commands.

import type { Compared, Preview, SourceListing } from "../../../src/contract.ts"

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
export const upstream = async (source: string) => (await (await api(`/api/upstream?source=${encodeURIComponent(source)}`)).json()) as SourceListing

/** A category's presets side by side (`compare <category> --json`). */
export const compare = async (category: string) => (await (await api(`/api/compare?category=${encodeURIComponent(category)}`)).json()) as Compared

export const fmt = (n: number) => n.toLocaleString("en")
export const stripAnsi = (s: string) => s.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "")
export const short = (ref?: string) => (ref ? ref.slice(0, 7) : null)
export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`

export const SOURCES = [
  { id: "env", label: "Env variable", long: "environment variable", placeholder: "DEPLOY_TOKEN" },
  { id: "gh", label: "GitHub secret", long: "GitHub Actions secret", placeholder: "DEPLOY_KEY" },
  { id: "keychain", label: "Keychain", long: "OS keychain", placeholder: "service/account" },
  { id: "file", label: "Key file", long: "key file", placeholder: "~/.ssh/id_ed25519" },
] as const
export const sourceLabel = (ref: string) => SOURCES.find((x) => ref.startsWith(`${x.id}:`))?.long ?? "reference"
