// The All skills tab: every skill any agent can see (`hashstack skills --json`),
// searchable and filterable. A row opens a sheet with its SKILL.md as plain
// text and the CLI's disable, enable, remove, update and plugin commands; removed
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
import { api, plural, short } from "@/lib/hashstack"
import type { AgentName, ListedRow, PluginListed, State } from "../../../src/contract.ts"
import { WORDS } from "../../../src/words.ts"
import { usePanel, type ConfirmRequest } from "@/lib/panel"
import { cn } from "@/lib/utils"

export type Skills = { skills: ListedRow[]; plugins: PluginListed[]; error: string | null }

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

/** The agents that read skill folders, one fixed slot each; an agent's logo id is its name. */
const READERS: AgentName[] = ["claude", "codex", "gemini", "agy", "cursor"]
const OWNER_KINDS = Object.keys(WORDS.owner) as ListedRow["owner"]["kind"][]
const STATES = Object.keys(WORDS.state) as ListedRow["state"][]
const ALL = "all"
const live = (r: ListedRow) => r.state !== "disabled" && r.state !== "missing"
/** The agent folder a row sits in, short: ".claude" for ~/.claude/skills/x. */
const home = (r: ListedRow) =>
  r.where.path ? r.where.pathDisplay.slice(0, r.where.pathDisplay.lastIndexOf("/")).replace(/^~\//, "").replace(/\/skills$/, "") : "the disabled store"

function ownerText(s: State, r: ListedRow): string {
  const o = r.owner
  if (o.kind === "category") return s.stack.categories.find((c) => c.id === o.category)?.title ?? o.category
  if (o.kind === "connector") return s.connectors.find((c) => c.name === o.connector)?.title ?? o.connector
  if (o.kind === "plugin") return o.plugin.split("@")[0]
  return WORDS.owner[o.kind]
}

function StateChip({ state }: { state: ListedRow["state"] }) {
  const label = WORDS.state[state]
  if (state === "enabled") return <span className="text-muted-foreground">{label}</span>
  return (
    <Badge
      variant="outline"
      className={cn(
        "font-normal",
        state === "disabled" && "text-muted-foreground",
        state === "reenabled" && "border-warn/40 text-warn",
        state === "missing" && "border-destructive/40 text-destructive",
      )}
    >
      {label}
    </Badge>
  )
}

function Readers({ r }: { r: ListedRow }) {
  if (!r.readers.length) return <span className="text-muted-foreground">No agent</span>
  return (
    <span className="flex items-center gap-1">
      {/* One fixed slot per agent, so an agent sits in the same column on every row. */}
      {READERS.map((agent) => {
        const x = r.readers.find((y) => y.agent === agent)
        if (!x) return <span key={agent} className="size-5 shrink-0" />
        const name = WORDS.agent[agent]
        return (
          // Unconfirmed readers are faded: no docs or probe says the agent reads this folder.
          <span key={x.agent} title={`${name} (${x.confidence})`} className={cn("inline-flex", x.confidence === "unconfirmed" && "opacity-40")}>
            <Logo id={agent} size="xs" />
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
function Reader({ r }: { r: ListedRow }) {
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
  if (!live(r)) return <p className="text-muted-foreground">{r.state === "disabled" ? "Disabled: enable it to read it." : "Its link is broken, so there's nothing to read."}</p>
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

function Detail({ s, r, rows, onOpen, plugins }: { s: State; r: ListedRow; rows: ListedRow[]; onOpen: (id: string) => void; plugins: PluginListed[] }) {
  const { run, confirm, running } = usePanel()
  const o = r.owner
  const ref = o.kind === "category" || o.kind === "notChosen" ? o.ref : null
  const src = ref ? sourceOf(s, ref) : null
  const plugin = o.kind === "plugin" ? plugins.find((p) => p.id === o.plugin) : undefined
  const others = [...r.installedTwice.map((id) => ({ id, why: "installed twice" })), ...r.similar.map((n) => ({ id: n.id, why: `similar description (${Math.round(n.score * 100)}%)` }))]
  const disabled = r.state === "disabled"
  const update = r.update

  async function act(req: ConfirmRequest, action: string, extra: Record<string, unknown>) {
    if ((await confirm(req)) == null) return
    onOpen("") // closed, so the action's output isn't hidden behind the sheet
    await run(action, null, extra)
  }
  function disableSkill() {
    const category = o.kind === "category" ? ownerText(s, r) : null
    act(
      {
        title: `Disable ${r.name}?`,
        body: (
          <>
            <p>Its folder moves to ~/.config/hashstack/disabled/, where no agent reads it. Enable puts it back, offline.</p>
            {category && (
              <p>
                It's chosen in {category}, so disabling it takes it out there and {category} becomes your own mix.
              </p>
            )}
          </>
        ),
        ok: "Disable",
      },
      "skill-disable",
      { id: r.id },
    )
  }
  function enableSkill() {
    act(
      {
        title: `Enable ${r.name}?`,
        body: (
          <>
            <p>It goes back where it was, and agents load it from their next session.</p>
            {o.kind === "notChosen" && (
              <p>No category chooses it now. If exactly one category offers it, enabling adds it there again; otherwise the next Apply disables it again.</p>
            )}
          </>
        ),
        ok: "Enable",
      },
      "skill-enable",
      { id: r.id },
    )
  }
  function remove() {
    act(
      {
        title: `Remove ${r.name}?`,
        body: (
          <>
            <p>
              It's moved to a backup first: <code className="break-all">~/.config/hashstack/backups/skills/&lt;date&gt;-{r.id}/</code>
            </p>
            <p>Restore, under Removed skills, puts it back where it was.</p>
          </>
        ),
        ok: "Remove",
        destructive: true,
      },
      "skill-remove",
      { id: r.id },
    )
  }
  function upgrade() {
    const pin = r.updateAvailable
    const body =
      update === "pin" && pin ? (
        <>
          <p>
            It goes from {short(pin.have)} to the tested version {short(pin.pin)}, installed again{src?.kind === "skills-cli" ? ` from ${src.repo}` : ""}. Its
            folder is replaced, so edits you made to it are lost.
          </p>
          {disabled && <p>It's disabled: the disabled copy is updated and stays disabled.</p>}
        </>
      ) : update === "unpinned" ? (
        <>
          <p>
            hashstack runs <code>skills update</code> for it. It's your own skill from {r.tracked?.source}, so hashstack doesn't hold it to a tested version: it moves to whatever its
            skills lockfile entry names.
          </p>
          <p>Edits you made to its folder are lost.</p>
        </>
      ) : (
        <p>
          hashstack runs <code className="break-all">claude plugin update {plugin?.id}</code>, which updates the whole plugin. Skills of it you disabled stay disabled.
          Claude Code loads the new version from its next session.
        </p>
      )
    const title = update === "plugin" ? `Update the Claude plugin ${plugin?.id.split("@")[0]}?` : `Update ${r.name}?`
    act({ title, body, ok: update === "plugin" ? "Update plugin" : "Update" }, "skill-update", { id: r.id })
  }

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
          {disabled ? (
            <Button id="skill-enable" size="sm" disabled={running} onClick={enableSkill}>
              Enable
            </Button>
          ) : (
            <Button id="skill-disable" size="sm" variant="outline" disabled={running || Boolean(r.disableRefused) || r.state === "missing"} onClick={disableSkill}>
              Disable
            </Button>
          )}
          {update && (
            <Button id="skill-update" size="sm" variant="outline" disabled={running} onClick={upgrade}>
              {update === "plugin" ? "Update plugin" : "Update"}
            </Button>
          )}
          <Button id="skill-remove" size="sm" variant="outline" disabled={running || Boolean(r.removeRefused)} onClick={remove} className="text-destructive">
            Remove
          </Button>
        </div>
        {(r.disableRefused || r.removeRefused) && (
          <p className="-mt-3 flex gap-1.5 text-xs text-muted-foreground">
            <CircleAlert className="mt-0.5 size-3.5 shrink-0" />
            {[r.disableRefused && !disabled ? `Can't disable: ${r.disableRefused}.` : null, r.removeRefused ? `Can't remove: ${r.removeRefused}.` : null].filter(Boolean).join(" ")}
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
            {r.where.path ? <code className="font-mono text-xs break-all">{r.where.pathDisplay}</code> : "In the disabled store"}
            {r.where.link && <code className="block font-mono text-xs break-all text-muted-foreground">→ {r.where.linkDisplay}</code>}
          </Fact>
          <Fact label="Scope">{r.where.scope === "global" ? "Every project" : r.where.scope.projectDisplay}</Fact>
          <Fact label="Read by">
            {r.readers.length ? r.readers.map((x) => `${WORDS.agent[x.agent]}${x.confidence === "unconfirmed" ? " (unconfirmed)" : x.confidence === "probed" ? " (confirmed by probe)" : ""}`).join(", ") : "No agent"}
          </Fact>
          <Fact label="Tokens">≈ {r.tokens} always loaded</Fact>
          {r.updateAvailable ? (
            <Fact label="Version">
              Update available
              <span className="block text-xs text-muted-foreground">
                Installed <span title={r.updateAvailable.have}>{short(r.updateAvailable.have)}</span>
                {src?.kind === "skills-cli" ? ", older than the tested version below" : <>; the tested version is <span title={r.updateAvailable.pin}>{short(r.updateAvailable.pin)}</span></>}
              </span>
            </Fact>
          ) : r.tracked ? (
            <Fact label="From">
              <code className="font-mono text-xs">{r.tracked.source}</code>
              <span className="block text-xs text-muted-foreground">Not held to a tested version by hashstack. Update runs <code>skills update</code>, which follows its skills lockfile entry.</span>
            </Fact>
          ) : (
            o.kind === "yours" && <Fact label="From">Not known</Fact>
          )}
          {ref && (
            <Fact label="Source">
              <code className="font-mono text-xs">{ref}</code>
              {src?.kind === "skills-cli" && (
                <span className="block text-xs text-muted-foreground">
                  <CreditLink credit={src.credit} /> · {src.licence} · tested version <span title={src.ref}>{short(src.ref)}</span>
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
            <h3 className="text-xs font-medium text-muted-foreground">Installed twice or similar</h3>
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
                      {other?.where.path && ` · ${other.where.pathDisplay}`}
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
    const ok = await confirm({
      title: `${on ? "Disable" : "Enable"} the Claude plugin ${p.id.split("@")[0]}?`,
      body: `hashstack runs claude plugin ${on ? "disable" : "enable"} ${p.id}. Claude Code ${on ? "stops loading" : "loads"} its skills, commands and hooks from its next session.`,
      ok: on ? "Disable" : "Enable",
    })
    if (ok == null) return
    onRun?.()
    run("plugin-set", null, { id: p.id, enabled: !on })
  }
  return (
    <li className="flex items-center gap-3 px-4 py-2.5 text-sm">
      <span className="min-w-0 flex-1">
        <code className="font-mono text-[13px]">{p.id}</code> <span className="text-xs text-muted-foreground">{p.version}</span>
        {p.enabled === "unknown" && <span className="block text-xs text-muted-foreground">Claude didn't say whether it's enabled; needs claude on your PATH.</span>}
      </span>
      <Switch checked={on} disabled={running || p.enabled === "unknown"} aria-label={`Claude plugin ${p.id}`} onCheckedChange={toggle} />
    </li>
  )
}

/** "Claude Code updated x; 1 skill you disabled was re-enabled", per plugin, with Disable again and Keep it. */
function Reenabled({ rows }: { rows: ListedRow[] }) {
  const { run, confirm, running } = usePanel()
  const groups = new Map<string, ListedRow[]>()
  for (const r of rows) {
    const key = r.owner.kind === "plugin" ? r.owner.plugin : ""
    groups.set(key, [...(groups.get(key) ?? []), r])
  }
  async function each(group: ListedRow[], again: boolean) {
    const names = group.map((r) => r.name).join(", ")
    const ok = await confirm(
      again
        ? { title: `Disable ${names} again?`, body: "It moves back to the disabled store, as the newer copy.", ok: "Disable again" }
        : { title: `Keep ${names}?`, body: "hashstack stops disabling it, and the older disabled copy is dropped.", ok: "Keep it" },
    )
    if (ok == null) return
    for (const r of group) if ((await run(again ? "skill-disable" : "skill-enable", null, { id: r.id })) !== 0) return
  }
  return (
    <>
      {[...groups].map(([plugin, group]) => (
        <div key={plugin} role="status" id="reenabled" className="mb-4 flex gap-3 rounded-lg border border-warn/30 bg-warn/5 px-4 py-3 text-sm">
          <CircleAlert className="mt-1.5 size-4 shrink-0 text-warn" />
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-2">
            <p className="min-w-[14rem] flex-1">
              {plugin ? `Claude Code updated ${plugin.split("@")[0]}; ` : ""}
              {plural(group.length, "skill")} you disabled {group.length === 1 ? "was" : "were"} re-enabled: <span className="font-mono">{group.map((r) => r.name).join(", ")}</span>
            </p>
            <span className="flex gap-2">
              <Button size="sm" disabled={running} onClick={() => each(group, true)}>
                Disable again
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
  const [twice, setTwice] = useState(false)
  const [updates, setUpdates] = useState(false)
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
        (!twice || r.installedTwice.length > 0 || r.similar.length > 0) &&
        (!updates || r.updateAvailable !== undefined),
    )
  }, [rows, q, agent, owner, state, scope, twice, updates])
  const open = rows.find((r) => r.id === openId)

  async function addProject(e: FormEvent) {
    e.preventDefault()
    const path = dir.trim()
    if (!path) return
    const ok = await confirm({ title: "Add this project folder?", body: `hashstack lists the skills in ${path} too. It checks the folder first.`, ok: "Add folder" })
    if (ok == null) return
    if ((await run("project-add", null, { dir: path })) === 0) setDir("")
  }
  async function restore(b: State["removed"][number]) {
    const ok = await confirm({ title: "Restore this skill?", body: `It goes back to ${b.origin}, links and lockfile entry included.`, ok: "Restore" })
    if (ok != null) run("skill-restore", null, { backup: b.id })
  }

  return (
    <>
      <PanelHead title="All skills" hint="Every skill your agents can see: who owns it, which agents read it, and what it loads into every session." />
      <Reenabled rows={rows.filter((r) => r.state === "reenabled")} />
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
          {READERS.map((id) => (
            <NativeSelectOption key={id} value={id}>
              {WORDS.agent[id]}
            </NativeSelectOption>
          ))}
        </Filter>
        <Filter id="filter-owner" label="Owner" value={owner} onChange={setOwner}>
          <NativeSelectOption value={ALL}>All owners</NativeSelectOption>
          {OWNER_KINDS.map((k) => (
            <NativeSelectOption key={k} value={k}>
              {WORDS.owner[k]}
            </NativeSelectOption>
          ))}
        </Filter>
        <Filter id="filter-state" label="State" value={state} onChange={setState}>
          <NativeSelectOption value={ALL}>All states</NativeSelectOption>
          {STATES.map((k) => (
            <NativeSelectOption key={k} value={k}>
              {WORDS.state[k]}
            </NativeSelectOption>
          ))}
        </Filter>
        <span className="col-span-3 flex flex-wrap gap-x-4">
          <label className="flex h-8 items-center gap-2 px-1 text-sm">
            <Checkbox id="filter-twice" checked={twice} onCheckedChange={(v) => setTwice(v === true)} />
            Installed twice or similar
          </label>
          <label className="flex h-8 items-center gap-2 px-1 text-sm">
            <Checkbox id="filter-update" checked={updates} onCheckedChange={(v) => setUpdates(v === true)} />
            Update available
          </label>
        </span>
      </div>
      <div className="mb-4 flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        <Filter id="filter-scope" label="Folder" value={scope} onChange={setScope}>
          <NativeSelectOption value={ALL}>Home and projects</NativeSelectOption>
          <NativeSelectOption value="global">Home folder only</NativeSelectOption>
          {s.projects.map((p, i) => (
            <NativeSelectOption key={p} value={p}>
              {s.projectsDisplay[i]}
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
                      {r.where.scope !== "global" && <span className="shrink-0">In {r.where.scope.projectDisplay}</span>}
                      {/* Same-name rows differ only by where they live, so say where. */}
                      {r.installedTwice.length > 0 && <span className="min-w-0 shrink-0 truncate text-warn max-sm:shrink">Installed twice, in {home(r)}</span>}
                      {r.similar.length > 0 && <span className="shrink-0">Similar</span>}
                      {r.updateAvailable && (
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
      {s.removed.length > 0 && (
        <section className="mt-8">
          <h3 className="mb-2 text-sm font-medium">Removed skills</h3>
          <Group id="removed">
            {s.removed.map((b) => (
              <li key={b.id} className="flex items-center gap-3 px-4 py-2.5 text-sm">
                <span className="min-w-0 flex-1">
                  <code className="block truncate font-mono text-[13px]">{b.originDisplay}</code>
                  <span className="text-xs text-muted-foreground">Removed {b.removedAt.slice(0, 16).replace("T", " ")} UTC</span>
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
