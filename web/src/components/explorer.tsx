// The Skills tab: every skill any agent can see (`hashstack skills --json`),
// searchable and filterable. A row opens a sheet with its SKILL.md as plain
// text and the CLI's park, unpark, delete, update and plugin commands; deleted
// skills and Claude's plugins are listed below the table.
import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react"
import { CircleAlert, FolderPlus, Search } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet"
import { Switch } from "@/components/ui/switch"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Logo } from "@/components/logo"
import { CreditLink, Empty, Group, PanelHead } from "@/components/panels"
import { api, plural, short, tilde, type PluginListed, type SkillRow, type State } from "@/lib/hashstack"
import { usePanel, type ConfirmRequest } from "@/lib/panel"
import { cn } from "@/lib/utils"

export type Skills = { skills: SkillRow[]; plugins: PluginListed[]; error: string | null }

/** The explorer's data, fetched again whenever the panel's state reloads, which it does after every action. */
export function useSkills(s: State | null): Skills {
  const [data, setData] = useState<Skills>({ skills: [], plugins: [], error: null })
  useEffect(() => {
    if (!s) return
    let live = true
    api("/api/skills")
      .then((r) => r.json())
      .then(
        (d: Omit<Skills, "error">) => live && setData({ ...d, error: null }),
        (e: Error) => live && setData((x) => ({ ...x, error: e.message })),
      )
    return () => {
      live = false
    }
  }, [s])
  return data
}

const READERS: Record<string, [string, string]> = {
  claude: ["Claude Code", "claude"],
  codex: ["Codex", "codex"],
  gemini: ["Gemini CLI", "gemini"],
  antigravity: ["Antigravity", "agy"],
  cursor: ["Cursor", "cursor"],
}
const OWNER_KINDS: [SkillRow["owner"]["kind"], string][] = [
  ["category", "A category"],
  ["connector", "A connector"],
  ["plugin", "A Claude plugin"],
  ["managed-unselected", "Not picked"],
  ["yours", "Yours"],
]
const STATES: [SkillRow["state"], string][] = [
  ["active", "Active"],
  ["parked", "Parked"],
  ["drifted", "Came back"],
  ["modified", "Modified"],
  ["missing", "Broken link"],
]
const ALL = "all"
const live = (r: SkillRow) => r.state !== "parked" && r.state !== "missing"
/** The agent folder a row sits in, short: ".claude" for ~/.claude/skills/x. */
const home = (s: State, r: SkillRow) =>
  r.where.path ? tilde(s.home, r.where.path.slice(0, r.where.path.lastIndexOf("/"))).replace(/^~\//, "").replace(/\/skills$/, "") : "the park store"

function ownerText(s: State, r: SkillRow): string {
  const o = r.owner
  if (o.kind === "category") return s.stack.categories.find((c) => c.id === o.category)?.title ?? o.category
  if (o.kind === "connector") return s.connectors.find((c) => c.name === o.connector)?.title ?? o.connector
  if (o.kind === "plugin") return o.plugin.split("@")[0]
  return o.kind === "yours" ? "Yours" : "Not picked"
}

function StateChip({ state }: { state: SkillRow["state"] }) {
  const label = STATES.find(([k]) => k === state)?.[1]
  if (state === "active") return <span className="text-muted-foreground">{label}</span>
  return (
    <Badge
      variant="outline"
      className={cn(
        "font-normal",
        state === "parked" && "text-muted-foreground",
        (state === "drifted" || state === "modified") && "border-warn/40 text-warn",
        state === "missing" && "border-destructive/40 text-destructive",
      )}
    >
      {label}
    </Badge>
  )
}

function Readers({ r }: { r: SkillRow }) {
  if (!r.readers.length) return <span className="text-muted-foreground">No agent</span>
  return (
    <span className="flex items-center gap-1">
      {/* One fixed slot per agent, so an agent sits in the same column on every row. */}
      {Object.keys(READERS).map((agent) => {
        const x = r.readers.find((y) => y.agent === agent)
        if (!x) return <span key={agent} className="size-5 shrink-0" />
        const [name, logo] = READERS[agent]
        return (
          // Unconfirmed readers are faded: no docs or probe says the agent reads this folder.
          <span key={x.agent} title={`${name} (${x.confidence})`} className={cn("inline-flex", x.confidence === "unconfirmed" && "opacity-40")}>
            <Logo id={logo} size="xs" />
            <span className="sr-only">
              {name} ({x.confidence})
            </span>
          </span>
        )
      })}
    </span>
  )
}

/** Where a managed skill comes from: its source as the Stack tab shows it. */
function sourceOf(s: State, ref: string) {
  const sid = ref.slice(0, ref.indexOf(":"))
  for (const c of [...s.stack.categories.flatMap((c) => c.sources), ...s.connectors.map((c) => c.source)]) if (c.id === sid) return c
  return null
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[7rem_1fr] gap-3 py-1.5">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  )
}

type Text = { id: string; text: string; cut: string | null } | { id: string; error: string }

/** The row's SKILL.md, fetched as plain text and shown in a <pre>: never rendered as HTML or markdown. */
function Reader({ r }: { r: SkillRow }) {
  const [text, setText] = useState<Text | null>(null)
  useEffect(() => {
    if (!live(r)) return
    let on = true
    api(`/api/skill?id=${r.id}`).then(
      async (res) => on && setText({ id: r.id, text: await res.text(), cut: res.headers.get("x-hashstack-truncated") }),
      (e: Error) => on && setText({ id: r.id, error: e.message }),
    )
    return () => {
      on = false
    }
  }, [r])
  if (!live(r)) return <p className="text-muted-foreground">{r.state === "parked" ? "Parked: unpark it to read it." : "Its link is broken, so there's nothing to read."}</p>
  if (!text || text.id !== r.id) return <p className="text-muted-foreground">Loading…</p>
  if ("error" in text) return <p className="text-destructive">{text.error}</p>
  return (
    <>
      <pre id="skill-text" className="max-h-[28rem] overflow-auto rounded-lg border border-border bg-muted/40 p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap break-words">
        {text.text}
      </pre>
      {text.cut && <p className="text-xs text-muted-foreground">Showing the first 256 KB of {Number(text.cut).toLocaleString("en")} bytes.</p>}
    </>
  )
}

function Detail({ s, r, rows, onOpen, plugins }: { s: State; r: SkillRow; rows: SkillRow[]; onOpen: (id: string) => void; plugins: PluginListed[] }) {
  const { run, confirm, running } = usePanel()
  const o = r.owner
  const ref = o.kind === "category" || o.kind === "managed-unselected" ? o.ref : null
  const src = ref ? sourceOf(s, ref) : null
  const plugin = o.kind === "plugin" ? plugins.find((p) => p.id === o.plugin) : undefined
  const others = [...r.duplicates.map((id) => ({ id, why: "same name" })), ...r.near.map((n) => ({ id: n.id, why: `similar description (${Math.round(n.score * 100)}%)` }))]
  const parked = r.state === "parked"
  // What Update does here: a hashstack skill to its pin, your own through skills update, a plugin through Claude.
  const update = r.behind ? "pin" : r.tracked ? "unpinned" : plugin && plugin.enabled !== "unknown" ? "plugin" : null

  async function act(req: ConfirmRequest, action: string, extra: Record<string, unknown>) {
    if ((await confirm(req)) == null) return
    onOpen("") // closed, so the action's output isn't hidden behind the sheet
    await run(action, null, extra)
  }
  function park() {
    const category = o.kind === "category" ? ownerText(s, r) : null
    act(
      {
        title: `Park ${r.name}?`,
        body: (
          <>
            <p>Its folder moves to ~/.config/hashstack/parked/, where no agent reads it. Unpark puts it back, offline.</p>
            {category && (
              <p>
                It's picked in {category}, so parking it unticks it there and {category} becomes Custom.
              </p>
            )}
          </>
        ),
        ok: "Park",
      },
      "skill-park",
      { id: r.id },
    )
  }
  function unpark() {
    act(
      {
        title: `Unpark ${r.name}?`,
        body: (
          <>
            <p>It goes back where it was, and agents load it from their next session.</p>
            {o.kind === "managed-unselected" && (
              <p>No category picks it now. If exactly one category offers it, unparking ticks it there again; otherwise the next Apply parks it again.</p>
            )}
          </>
        ),
        ok: "Unpark",
      },
      "skill-unpark",
      { id: r.id },
    )
  }
  function remove() {
    act(
      {
        title: `Delete ${r.name}?`,
        body: (
          <>
            <p>
              It's moved to a backup first: <code className="break-all">~/.config/hashstack/backups/skills/&lt;date&gt;-{r.id}/</code>
            </p>
            <p>Restore, under Deleted skills, puts it back where it was.</p>
          </>
        ),
        ok: "Delete",
        destructive: true,
      },
      "skill-delete",
      { id: r.id },
    )
  }
  function upgrade() {
    const pin = r.behind
    const body =
      update === "pin" && pin ? (
        <>
          <p>
            It goes from {short(pin.have)} to the manifest's pin {short(pin.pin)}, installed again{src?.kind === "skills-cli" ? ` from ${src.repo}` : ""}. Its
            folder is replaced, so edits you made to it are lost.
          </p>
          {parked && <p>It's parked: the parked copy is updated and stays parked.</p>}
        </>
      ) : update === "unpinned" ? (
        <>
          <p>
            hashstack runs <code>skills update</code> for it. It's your own skill from {r.tracked?.source}, so hashstack doesn't pin it: it moves to whatever its
            skills lockfile entry names.
          </p>
          <p>Edits you made to its folder are lost.</p>
        </>
      ) : (
        <p>
          hashstack runs <code className="break-all">claude plugin update {plugin?.id}</code>, which updates the whole plugin. Skills of it you parked stay parked.
          Claude Code loads the new version from its next session.
        </p>
      )
    const title = update === "plugin" ? `Update the Claude plugin ${plugin?.id.split("@")[0]}?` : `Update ${r.name}?`
    act({ title, body, ok: update === "plugin" ? "Update plugin" : "Update" }, "skill-update", { id: r.id })
  }
  const noDelete =
    o.kind === "category" ? `${ownerText(s, r)} picks it, so Apply would install it again. Park it first.` : o.kind === "connector" ? `It comes with ${ownerText(s, r)}. Disconnect that first.` : null

  return (
    <>
      <SheetHeader className="pr-12">
        <SheetTitle id="skill-detail-title" className="font-mono">
          {r.name}
        </SheetTitle>
        <SheetDescription>{r.description || "No description."}</SheetDescription>
      </SheetHeader>
      <div className="flex flex-col gap-5 px-4 pb-6">
        <div className="flex flex-wrap gap-2">
          {parked ? (
            <Button id="skill-unpark" size="sm" disabled={running} onClick={unpark}>
              Unpark
            </Button>
          ) : (
            <Button id="skill-park" size="sm" variant="outline" disabled={running || Boolean(r.parkRefused) || r.state === "missing"} onClick={park}>
              Park
            </Button>
          )}
          {update && (
            <Button id="skill-update" size="sm" variant="outline" disabled={running} onClick={upgrade}>
              {update === "plugin" ? "Update plugin" : "Update"}
            </Button>
          )}
          <Button id="skill-delete" size="sm" variant="outline" disabled={running || Boolean(noDelete)} onClick={remove} className="text-destructive">
            Delete
          </Button>
        </div>
        {(r.parkRefused || noDelete) && (
          <p className="-mt-3 flex gap-1.5 text-xs text-muted-foreground">
            <CircleAlert className="mt-0.5 size-3.5 shrink-0" />
            {[r.parkRefused && !parked ? `Can't park: ${r.parkRefused}.` : null, noDelete].filter(Boolean).join(" ")}
          </p>
        )}
        {plugin && (
          <Group>
            <PluginRow p={plugin} onRun={() => onOpen("")} />
          </Group>
        )}
        <dl className="divide-y divide-border text-sm">
          <Fact label="State">
            <StateChip state={r.state} />
          </Fact>
          <Fact label="Owner">{o.kind === "plugin" ? <code className="font-mono text-xs">{o.plugin}</code> : ownerText(s, r)}</Fact>
          <Fact label="Where">
            {r.where.path ? <code className="font-mono text-xs break-all">{tilde(s.home, r.where.path)}</code> : "In the park store"}
            {r.where.link && <code className="block font-mono text-xs break-all text-muted-foreground">→ {tilde(s.home, r.where.link)}</code>}
          </Fact>
          <Fact label="Scope">{r.where.scope === "global" ? "Every project" : tilde(s.home, r.where.scope.project)}</Fact>
          <Fact label="Read by">
            {r.readers.length ? r.readers.map((x) => `${READERS[x.agent]?.[0] ?? x.agent}${x.confidence === "unconfirmed" ? " (unconfirmed)" : x.confidence === "probed" ? " (confirmed by probe)" : ""}`).join(", ") : "No agent"}
          </Fact>
          <Fact label="Tokens">≈ {r.tokens} always loaded</Fact>
          {r.behind ? (
            <Fact label="Version">
              Update available
              <span className="block text-xs text-muted-foreground">
                Installed <span title={r.behind.have}>{short(r.behind.have)}</span>; the manifest pins <span title={r.behind.pin}>{short(r.behind.pin)}</span>
              </span>
            </Fact>
          ) : o.kind === "plugin" ? (
            <Fact label="Version">{plugin ? `${plugin.version}, as Claude Code reports it` : "Unknown"}</Fact>
          ) : r.tracked ? (
            <Fact label="Upstream">
              <code className="font-mono text-xs">{r.tracked.source}</code>
              <span className="block text-xs text-muted-foreground">Not pinned by hashstack: Update moves it to whatever its skills lockfile entry names.</span>
            </Fact>
          ) : (
            o.kind === "yours" && <Fact label="Upstream">Upstream unknown</Fact>
          )}
          {ref && (
            <Fact label="Source">
              <code className="font-mono text-xs">{ref}</code>
              {src?.kind === "skills-cli" && (
                <span className="block text-xs text-muted-foreground">
                  <CreditLink credit={src.credit} /> · {src.licence} · pinned at <span title={src.ref}>{short(src.ref)}</span>
                </span>
              )}
            </Fact>
          )}
          <Fact label="Id">
            <code className="font-mono text-xs">{r.id}</code>
          </Fact>
        </dl>
        {others.length > 0 && (
          <section className="flex flex-col gap-1.5">
            <h3 className="text-xs font-medium text-muted-foreground">Duplicates</h3>
            <ul className="flex flex-col gap-1">
              {others.map((d) => {
                const other = rows.find((x) => x.id === d.id)
                return (
                  <li key={d.id + d.why}>
                    <button type="button" className="text-left text-sm underline-offset-3 hover:underline" onClick={() => onOpen(d.id)}>
                      <span className="font-mono">{other?.name ?? d.id}</span>
                    </button>
                    <span className="text-xs text-muted-foreground">
                      {" "}
                      · {d.why}
                      {other?.where.path && ` · ${tilde(s.home, other.where.path)}`}
                    </span>
                  </li>
                )
              })}
            </ul>
          </section>
        )}
        <section className="flex flex-col gap-1.5">
          <h3 className="text-xs font-medium text-muted-foreground">SKILL.md</h3>
          <Reader r={r} />
        </section>
      </div>
    </>
  )
}

/** `onRun`: called once the switch is confirmed, before the command runs (the sheet closes, so its output shows). */
function PluginRow({ p, onRun }: { p: PluginListed; onRun?: () => void }) {
  const { run, confirm, running } = usePanel()
  const on = p.enabled === true
  async function toggle() {
    const verb = on ? "off" : "on"
    const ok = await confirm({
      title: `Turn the Claude plugin ${p.id.split("@")[0]} ${verb}?`,
      body: `hashstack runs claude plugin ${on ? "disable" : "enable"} ${p.id}. Claude Code ${on ? "stops loading" : "loads"} its skills, commands and hooks from its next session.`,
      ok: on ? "Turn off" : "Turn on",
    })
    if (ok == null) return
    onRun?.()
    run("plugin-set", null, { id: p.id, enabled: !on })
  }
  return (
    <li className="flex items-center gap-3 px-4 py-2.5 text-sm">
      <span className="min-w-0 flex-1">
        <code className="font-mono text-[13px]">{p.id}</code> <span className="text-xs text-muted-foreground">{p.version}</span>
        {p.enabled === "unknown" && <span className="block text-xs text-muted-foreground">Claude didn't say whether it's on; needs claude on your PATH.</span>}
      </span>
      <Switch checked={on} disabled={running || p.enabled === "unknown"} aria-label={`Claude plugin ${p.id}`} onCheckedChange={toggle} />
    </li>
  )
}

/** "Claude Code updated x; 1 skill you parked came back", per plugin, with Park again and Keep it. */
function Drift({ rows }: { rows: SkillRow[] }) {
  const { run, confirm, running } = usePanel()
  const groups = new Map<string, SkillRow[]>()
  for (const r of rows) {
    const key = r.owner.kind === "plugin" ? r.owner.plugin : ""
    groups.set(key, [...(groups.get(key) ?? []), r])
  }
  async function each(group: SkillRow[], again: boolean) {
    const names = group.map((r) => r.name).join(", ")
    const ok = await confirm(
      again
        ? { title: `Park ${names} again?`, body: "It moves back to the park store, as the newer copy.", ok: "Park again" }
        : { title: `Keep ${names}?`, body: "hashstack stops parking it, and the older parked copy is dropped.", ok: "Keep it" },
    )
    if (ok == null) return
    for (const r of group) if ((await run(again ? "skill-park" : "skill-unpark", null, { id: r.id })) !== 0) return
  }
  return (
    <>
      {[...groups].map(([plugin, group]) => (
        <div key={plugin} role="status" id="drift" className="mb-4 flex gap-3 rounded-lg border border-warn/30 bg-warn/5 px-4 py-3 text-sm">
          <CircleAlert className="mt-1.5 size-4 shrink-0 text-warn" />
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-2">
            <p className="min-w-[14rem] flex-1">
              {plugin ? `Claude Code updated ${plugin.split("@")[0]}; ` : ""}
              {plural(group.length, "skill")} you parked came back: <span className="font-mono">{group.map((r) => r.name).join(", ")}</span>
            </p>
            <span className="flex gap-2">
              <Button size="sm" disabled={running} onClick={() => each(group, true)}>
                Park again
              </Button>
              <Button size="sm" variant="outline" disabled={running} onClick={() => each(group, false)}>
                Keep it
              </Button>
            </span>
          </div>
        </div>
      ))}
    </>
  )
}

function Filter({ id, label, value, onChange, children }: { id: string; label: string; value: string; onChange: (v: string) => void; children: ReactNode }) {
  return (
    <NativeSelect id={id} aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} size="sm" className="max-sm:w-full">
      {children}
    </NativeSelect>
  )
}

export function ExplorerPanel({ s, data }: { s: State; data: Skills }) {
  const { run, confirm, running } = usePanel()
  const [q, setQ] = useState("")
  const [agent, setAgent] = useState(ALL)
  const [owner, setOwner] = useState(ALL)
  const [state, setState] = useState(ALL)
  const [scope, setScope] = useState(ALL)
  const [dupes, setDupes] = useState(false)
  const [behind, setBehind] = useState(false)
  const [dir, setDir] = useState("")
  const [openId, setOpenId] = useState("")
  const rows = data.skills

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase()
    return rows.filter(
      (r) =>
        (!needle || r.name.toLowerCase().includes(needle) || r.description.toLowerCase().includes(needle)) &&
        (agent === ALL || r.readers.some((x) => x.agent === agent)) &&
        (owner === ALL || r.owner.kind === owner) &&
        (state === ALL || r.state === state) &&
        (scope === ALL || (scope === "global" ? r.where.scope === "global" : r.where.scope !== "global" && r.where.scope.project === scope)) &&
        (!dupes || r.duplicates.length > 0 || r.near.length > 0) &&
        (!behind || r.behind !== undefined),
    )
  }, [rows, q, agent, owner, state, scope, dupes, behind])
  const open = rows.find((r) => r.id === openId)

  async function addProject(e: FormEvent) {
    e.preventDefault()
    const path = dir.trim()
    if (!path) return
    const ok = await confirm({ title: "Add this project folder?", body: `hashstack lists the skills in ${path} too. It checks the folder first.`, ok: "Add folder" })
    if (ok == null) return
    if ((await run("project-add", null, { dir: path })) === 0) setDir("")
  }
  async function restore(b: State["deleted"][number]) {
    const ok = await confirm({ title: "Restore this skill?", body: `It goes back to ${b.origin}, links and lockfile entry included.`, ok: "Restore" })
    if (ok != null) run("skill-restore", null, { backup: b.id })
  }

  return (
    <>
      <PanelHead title="Skills" hint="Every skill your agents can see: who owns it, which agents read it, and what it costs in every session." />
      <Drift rows={rows.filter((r) => r.state === "drifted")} />
      {data.error && (
        <p role="alert" className="mb-4 flex items-center gap-2 text-sm text-destructive">
          <CircleAlert className="size-4 shrink-0" />
          {data.error}
        </p>
      )}
      <div className="mb-3 grid grid-cols-3 gap-2 sm:flex sm:flex-wrap sm:items-center">
        <label className="relative col-span-3 min-w-48 flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input id="skill-search" type="search" placeholder="Search names and descriptions" aria-label="Search skills" value={q} onChange={(e) => setQ(e.target.value)} className="h-8 pl-8" />
        </label>
        <Filter id="filter-agent" label="Agent" value={agent} onChange={setAgent}>
          <NativeSelectOption value={ALL}>All agents</NativeSelectOption>
          {Object.entries(READERS).map(([id, [name]]) => (
            <NativeSelectOption key={id} value={id}>
              {name}
            </NativeSelectOption>
          ))}
        </Filter>
        <Filter id="filter-owner" label="Owner" value={owner} onChange={setOwner}>
          <NativeSelectOption value={ALL}>All owners</NativeSelectOption>
          {OWNER_KINDS.map(([k, label]) => (
            <NativeSelectOption key={k} value={k}>
              {label}
            </NativeSelectOption>
          ))}
        </Filter>
        <Filter id="filter-state" label="State" value={state} onChange={setState}>
          <NativeSelectOption value={ALL}>All states</NativeSelectOption>
          {STATES.map(([k, label]) => (
            <NativeSelectOption key={k} value={k}>
              {label}
            </NativeSelectOption>
          ))}
        </Filter>
        <span className="col-span-3 flex flex-wrap gap-x-4">
          <label className="flex h-8 items-center gap-2 px-1 text-sm">
            <Checkbox id="filter-dupes" checked={dupes} onCheckedChange={(v) => setDupes(v === true)} />
            Duplicates only
          </label>
          <label className="flex h-8 items-center gap-2 px-1 text-sm">
            <Checkbox id="filter-update" checked={behind} onCheckedChange={(v) => setBehind(v === true)} />
            Update available
          </label>
        </span>
      </div>
      <div className="mb-4 flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        <Filter id="filter-scope" label="Folder" value={scope} onChange={setScope}>
          <NativeSelectOption value={ALL}>Home and projects</NativeSelectOption>
          <NativeSelectOption value="global">Home folder only</NativeSelectOption>
          {s.projects.map((p) => (
            <NativeSelectOption key={p} value={p}>
              {tilde(s.home, p)}
            </NativeSelectOption>
          ))}
        </Filter>
        <form onSubmit={addProject} className="flex flex-1 gap-2 sm:min-w-64">
          <Input
            id="project-dir"
            placeholder="/path/to/a/project"
            aria-label="Add project folder"
            autoComplete="off"
            spellCheck={false}
            value={dir}
            onChange={(e) => setDir(e.target.value)}
            className="h-8 font-mono text-[13px]"
          />
          <Button id="project-add" type="submit" size="sm" variant="outline" disabled={running || !dir.trim()}>
            <FolderPlus /> Add folder
          </Button>
        </form>
      </div>

      {shown.length ? (
        <div className="overflow-hidden rounded-xl border border-border bg-card">
          <Table id="skills">
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className="pl-4">Name</TableHead>
                <TableHead>Owner</TableHead>
                <TableHead className="max-sm:hidden">Read by</TableHead>
                <TableHead className="text-right max-sm:hidden">Tokens</TableHead>
                <TableHead className="pr-4">State</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {shown.map((r) => (
                <TableRow key={r.id} id={`skill-row-${r.id}`} data-state={r.state} className="cursor-pointer" onClick={() => setOpenId(r.id)}>
                  <TableCell className="w-[55%] max-w-0 pl-4 sm:w-[40%]">
                    <button type="button" className="block max-w-full truncate text-left font-mono text-[13px] outline-none focus-visible:underline" onClick={() => setOpenId(r.id)}>
                      {r.name}
                    </button>
                    <span className="flex min-w-0 items-center gap-1.5 overflow-hidden text-xs text-muted-foreground">
                      {r.where.scope !== "global" && <span className="shrink-0">In {tilde(s.home, r.where.scope.project)}</span>}
                      {/* Same-name rows differ only by where they live, so say where. */}
                      {r.duplicates.length > 0 && <span className="min-w-0 shrink-0 truncate text-warn max-sm:shrink">Duplicate in {home(s, r)}</span>}
                      {r.near.length > 0 && <span className="shrink-0">Similar</span>}
                      {r.behind && (
                        <Badge variant="outline" className="h-4 shrink-0 px-1 text-[11px] font-normal text-foreground">
                          Update available
                        </Badge>
                      )}
                      <span className="truncate">{r.description}</span>
                    </span>
                  </TableCell>
                  <TableCell className="max-w-28 truncate sm:max-w-36">{ownerText(s, r)}</TableCell>
                  <TableCell className="max-sm:hidden">
                    <Readers r={r} />
                  </TableCell>
                  <TableCell className="text-right text-muted-foreground tabular-nums max-sm:hidden">{r.tokens}</TableCell>
                  <TableCell className="pr-4">
                    <StateChip state={r.state} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      ) : (
        <Empty>{rows.length ? "No skill matches these filters." : "No skills found yet."}</Empty>
      )}
      <p className="mt-2 text-xs text-muted-foreground">
        {shown.length === rows.length ? plural(rows.length, "skill") : `${shown.length} of ${plural(rows.length, "skill")}`}
      </p>

      {data.plugins.length > 0 && (
        <section className="mt-8">
          <h3 className="mb-2 text-sm font-medium">Claude plugins</h3>
          <Group id="plugins">
            {data.plugins.map((p) => (
              <PluginRow key={p.id} p={p} />
            ))}
          </Group>
        </section>
      )}
      {s.deleted.length > 0 && (
        <section className="mt-8">
          <h3 className="mb-2 text-sm font-medium">Deleted skills</h3>
          <Group id="deleted">
            {s.deleted.map((b) => (
              <li key={b.id} className="flex items-center gap-3 px-4 py-2.5 text-sm">
                <span className="min-w-0 flex-1">
                  <code className="block truncate font-mono text-[13px]">{tilde(s.home, b.origin)}</code>
                  <span className="text-xs text-muted-foreground">Deleted {b.deletedAt.slice(0, 16).replace("T", " ")} UTC</span>
                </span>
                <Button size="sm" variant="outline" disabled={running} onClick={() => restore(b)}>
                  Restore
                </Button>
              </li>
            ))}
          </Group>
        </section>
      )}

      <Sheet open={Boolean(open)} onOpenChange={(o) => !o && setOpenId("")}>
        <SheetContent id="skill-detail" className="overflow-y-auto data-[side=right]:w-[92vw] data-[side=right]:sm:max-w-xl">
          {open && <Detail s={s} r={open} rows={rows} onOpen={setOpenId} plugins={data.plugins} />}
        </SheetContent>
      </Sheet>
    </>
  )
}
