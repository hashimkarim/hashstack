// Compare a category's presets side by side (a table when there is room,
// one card per preset when there isn't), and try one in a single project.
// Both read the CLI's own output: `compare --json`, and `try --dry-run --json`
// before anything is installed.
import { useEffect, useState, type ReactNode } from "react"
import { CircleAlert, ExternalLink, FolderOpen, LoaderCircle } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { CreditLink } from "@/components/panels"
import { PlanBody } from "@/components/stack"
import { compare, plural, previewAction, short } from "@/lib/hashstack"
import type { Category, Compared, Preview } from "../../../src/contract.ts"
import { usePanel } from "@/lib/panel"
import { cn } from "@/lib/utils"

type Column = Compared["presets"][number]
/** How many recent project folders the Try dialog offers. */
const RECENT = 5

const cost = (p: Column) =>
  p.tokens.unknown === p.count ? "Unknown until installed" : `~${p.tokens.known} tokens${p.tokens.unknown ? `, plus ${p.tokens.unknown} not on disk` : ""}`

/** The rows, in reading order: what you get, what it costs, what it needs, who made it, how it was checked, what it clashes with. */
const ROWS: [string, (p: Column) => ReactNode][] = [
  [
    "Skills",
    (p) => (
      <ul className="flex flex-col gap-0.5">
        {p.skills.map((s) => (
          <li key={s.ref} className="pl-4 -indent-4 font-mono text-[13px]">
            {/* Break only after a hyphen or ::, never inside a word; a continued name is indented, so it doesn't read as a second skill. */}
            {s.name.split(/(?<=-|::)/).map((part, i) => (
              <span key={i}>
                {i > 0 && <wbr />}
                {part}
              </span>
            ))}
          </li>
        ))}
        {p.manual.map((m) => (
          <li key={m} className="text-xs text-muted-foreground">
            + {m}, by hand
          </li>
        ))}
      </ul>
    ),
  ],
  ["Always-on cost", (p) => <span className={cn(p.tokens.unknown === p.count && "text-muted-foreground")}>{cost(p)}</span>],
  ["Needs", (p) => (p.requires.length ? <ul className="flex flex-col gap-0.5">{p.requires.map((r) => <li key={r.label}>{r.label}</li>)}</ul> : <span className="text-muted-foreground">Nothing else</span>)],
  [
    "Licence and credit",
    (p) => (
      <ul className="flex flex-col gap-0.5">
        {[...new Map(p.skills.map((s) => [s.credit, s])).values()].map((s) => (
          <li key={s.credit}>
            <CreditLink credit={s.credit} /> · <span className="whitespace-nowrap">{s.licence}</span>
          </li>
        ))}
      </ul>
    ),
  ],
  [
    "Checked",
    (p) =>
      p.check ? (
        <span>
          {p.check.date}, at{" "}
          {Object.entries(p.check.commits).map(([sid, sha], i) => (
            <span key={sid} title={`${sid} ${sha}`} className="font-mono text-xs">
              {i > 0 && ", "}
              {short(sha)}
            </span>
          ))}
        </span>
      ) : (
        <span className="text-muted-foreground">No check recorded</span>
      ),
  ],
  ["Note", (p) => (p.check ? <span className="text-muted-foreground">{p.check.note}</span> : null)],
  [
    "With your picks",
    (p) =>
      p.conflicts.length ? (
        <ul className="flex flex-col gap-1">
          {p.conflicts.map((w) => (
            <li key={w.refs.join() + w.why} className="flex gap-1.5 text-warn">
              <CircleAlert className="mt-0.5 size-3.5 shrink-0" />
              {w.why}
            </li>
          ))}
        </ul>
      ) : (
        <span className="text-muted-foreground">No conflicts</span>
      ),
  ],
]

function Actions({ p, current, onUse, onTry }: { p: Column; current: boolean; onUse: () => void; onTry: () => void }) {
  const { running } = usePanel()
  return (
    <div className="flex flex-wrap gap-2">
      <Button size="sm" variant={current ? "secondary" : "default"} onClick={onUse} disabled={running || current} data-use={p.id}>
        {current ? "Your choice" : "Use this"}
      </Button>
      <Button size="sm" variant="outline" onClick={onTry} disabled={running || !p.skills.length} data-try={p.id}>
        Try in a project…
      </Button>
    </div>
  )
}

function Title({ p, current }: { p: Column; current: boolean }) {
  return (
    <span className="flex flex-wrap items-center gap-1.5">
      <span className="font-medium text-foreground">{p.title}</span>
      {p.recommended && <Badge variant="secondary">Recommended</Badge>}
      {current && <Badge variant="outline">Current</Badge>}
    </span>
  )
}

function ListedNote({ l }: { l: Compared["listed"][number] }) {
  return (
    <div className="flex flex-col gap-1 text-xs text-muted-foreground/80">
      <span className="flex flex-wrap items-center gap-1.5">
        <Badge variant="outline" className="font-normal text-muted-foreground/80">
          Listed
        </Badge>
        <a href={l.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-medium underline-offset-3 hover:underline">
          {l.title} <ExternalLink className="size-3" />
        </a>
      </span>
      <span>{l.note} Not installable from here.</span>
    </div>
  )
}

function TryDialog({ c, p, projects, onClose, onDone }: { c: Category; p: Column; projects: string[]; onClose: () => void; onDone: () => void }) {
  const { confirm, run, running } = usePanel()
  const [project, setProject] = useState(projects.at(-1) ?? "")
  const [error, setError] = useState<string | null>(null)
  const [asking, setAsking] = useState(false)
  const recent = [...projects].reverse().slice(0, RECENT)

  async function preview() {
    setError(null)
    const body = { action: "try", category: c.id, preset: p.id, project: project.trim() }
    let plan: Preview
    try {
      plan = await previewAction(body)
    } catch (err) {
      return setError((err as Error).message)
    }
    const folder = project.trim().replace(/[\\/]+$/, "").split(/[\\/]/).pop()
    setAsking(true) // one dialog at a time: this one steps back while the confirm asks
    const ok = await confirm({
      title: `Try ${p.title} in the folder “${folder}”?`,
      body: (
        <>
          <p>Only this folder changes; your global setup is untouched.</p>
          <PlanBody p={plan} empty="Nothing to install there." />
        </>
      ),
      ok: "Install",
    })
    setAsking(false)
    if (ok == null) return
    onDone()
    await run("try", null, body)
  }

  return (
    <Dialog open={!asking} onOpenChange={(o) => !o && onClose()}>
      <DialogContent id="try-dialog" className="sm:max-w-lg" aria-describedby="try-desc">
        <form
          className="contents"
          onSubmit={(e) => {
            e.preventDefault()
            void preview()
          }}
        >
          <DialogHeader>
            <DialogTitle>Try {p.title} in one project</DialogTitle>
            <DialogDescription id="try-desc">
              Installs {plural(p.skills.length, "skill")} into that folder only. Your global {c.title} choice and global skills stay as they are.
            </DialogDescription>
          </DialogHeader>
          <label className="flex flex-col gap-1.5 text-sm" htmlFor="try-project">
            Project folder
            <Input
              id="try-project"
              autoFocus
              value={project}
              onChange={(e) => setProject(e.target.value)}
              placeholder="/home/you/Git/site"
              spellCheck={false}
              autoComplete="off"
              aria-invalid={error ? true : undefined}
              className="font-mono text-[13px]"
            />
            <span className="text-xs text-muted-foreground">The full path of an existing folder. Type it or paste it; the page can't open a folder picker.</span>
          </label>
          {error && (
            <p role="alert" className="flex gap-1.5 text-xs text-destructive">
              <CircleAlert className="mt-0.5 size-3.5 shrink-0" />
              {error}
            </p>
          )}
          {recent.length > 0 && (
            <div className="flex flex-col gap-1.5">
              <p className="text-xs text-muted-foreground">Recent folders</p>
              <ul className="flex flex-col gap-1">
                {recent.map((r) => (
                  <li key={r}>
                    <button
                      type="button"
                      onClick={() => setProject(r)}
                      className={cn("flex w-full items-center gap-2 rounded-md px-2 py-1 text-left font-mono text-xs hover:bg-muted", r === project && "bg-muted")}
                    >
                      <FolderOpen className="size-3.5 shrink-0 text-muted-foreground" />
                      <span className="truncate">{r}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button id="try-preview" type="submit" disabled={running || !project.trim()}>
              Show the steps
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/** The Compare dialog of one category card. `onUse` runs the card's own Apply flow for a preset. */
export function CompareDialog({ c, projects, onUse, onClose }: { c: Category; projects: string[]; onUse: (preset: string) => void; onClose: () => void }) {
  const [data, setData] = useState<Compared | { error: string } | null>(null)
  const [trying, setTrying] = useState<Column | null>(null)

  useEffect(() => {
    compare(c.id).then(setData, (err: Error) => setData({ error: err.message }))
  }, [c.id])

  const isCurrent = (p: Column) => data !== null && "presets" in data && typeof data.current === "object" && data.current.preset === p.id
  const use = (p: Column) => {
    onClose()
    onUse(p.id)
  }

  return (
    <>
      <Dialog open={!trying} onOpenChange={(o) => !o && onClose()}>
        <DialogContent id="compare" className="max-h-[90svh] overflow-y-auto sm:max-w-[min(72rem,calc(100vw-4rem))]" aria-describedby="compare-desc">
          <DialogHeader>
            <DialogTitle>Compare {c.title} choices</DialogTitle>
            <DialogDescription id="compare-desc">What each choice installs, what it costs in every session, and what it needs. Costs are known only for skills already on disk.</DialogDescription>
          </DialogHeader>
          {data === null && (
            <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
              <LoaderCircle className="size-4 animate-spin" /> Comparing…
            </p>
          )}
          {data && "error" in data && <p className="text-sm text-destructive">Couldn't compare: {data.error}</p>}
          {data && "presets" in data && (
            <>
              <div id="compare-table" className="hidden overflow-x-auto md:block">
                <table className="w-full table-fixed border-collapse text-sm">
                  <colgroup>
                    <col className="w-36" />
                    {data.presets.map((p) => (
                      <col key={p.id} />
                    ))}
                  </colgroup>
                  <thead>
                    <tr className="border-b border-border align-top">
                      <th className="py-2 pr-3 text-left text-xs font-normal text-muted-foreground" scope="col">
                        <span className="sr-only">Choice</span>
                      </th>
                      {data.presets.map((p) => (
                        <th key={p.id} scope="col" className={cn("px-3 py-2 text-left font-normal", isCurrent(p) && "bg-muted/50 dark:bg-white/[0.06]")}>
                          <Title p={p} current={isCurrent(p)} />
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {ROWS.map(([label, cell]) => (
                      <tr key={label} className="border-b border-border/60 align-top">
                        <th scope="row" className="py-2.5 pr-3 text-left text-xs font-normal text-muted-foreground">
                          {label}
                        </th>
                        {data.presets.map((p) => (
                          <td key={p.id} className={cn("px-3 py-2.5 break-words", isCurrent(p) && "bg-muted/50 dark:bg-white/[0.06]")}>
                            {cell(p)}
                          </td>
                        ))}
                      </tr>
                    ))}
                    <tr className="align-top">
                      <td />
                      {data.presets.map((p) => (
                        <td key={p.id} className={cn("px-3 py-3", isCurrent(p) && "bg-muted/50 dark:bg-white/[0.06]")}>
                          <Actions p={p} current={isCurrent(p)} onUse={() => use(p)} onTry={() => setTrying(p)} />
                        </td>
                      ))}
                    </tr>
                  </tbody>
                </table>
              </div>
              <ul id="compare-cards" className="flex flex-col gap-3 md:hidden">
                {data.presets.map((p) => (
                  <li key={p.id} className={cn("flex flex-col gap-2.5 rounded-lg border border-border p-3", isCurrent(p) && "bg-muted/40 dark:bg-white/[0.06]")}>
                    <Title p={p} current={isCurrent(p)} />
                    <dl className="grid grid-cols-1 gap-2 text-sm">
                      {ROWS.map(([label, cell]) => (
                        <div key={label} className="flex flex-col gap-0.5">
                          <dt className="text-xs text-muted-foreground">{label}</dt>
                          <dd className="break-words">{cell(p)}</dd>
                        </div>
                      ))}
                    </dl>
                    <Actions p={p} current={isCurrent(p)} onUse={() => use(p)} onTry={() => setTrying(p)} />
                  </li>
                ))}
              </ul>
              {data.listed.map((l) => (
                <ListedNote key={l.url} l={l} />
              ))}
            </>
          )}
        </DialogContent>
      </Dialog>
      {trying && <TryDialog c={c} p={trying} projects={projects} onClose={() => setTrying(null)} onDone={onClose} />}
    </>
  )
}
