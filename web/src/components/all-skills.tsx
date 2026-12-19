// All skills: every skill any agent sees, as `skills --json` lists it, with
// one switch each, and the removed skills with Restore. The page matches,
// sorts and filters nothing: it asks `/api/skills` and shows the answer.
import { useEffect, useRef, useState } from "react"
import { CircleAlert, Search } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import { Skeleton } from "@/components/ui/skeleton"
import { Switch } from "@/components/ui/switch"
import { api, fmt, plural } from "@/lib/hashstack"
import { usePanel, useStatus } from "@/lib/panel"
import { isUnsaved, unsaved, useUnsaved } from "@/lib/unsaved"
import { cn } from "@/lib/utils"
import type { ListedRow, State } from "../../../src/contract.ts"
import { WORDS } from "../../../src/words.ts"

const W = WORDS.skills
/** How long typing rests before the search is asked: each ask runs the CLI. */
const REST_MS = 250

type Query = { search: string; state: string; scope: string; sort: string }

/** The rows for `query`, asked again after each status read. While `busy`, `rows` is an earlier answer. The palette asks through it too. */
export function useRows(query: Query) {
  const { status } = useStatus()
  const [search, setSearch] = useState(query.search)
  useEffect(() => {
    const t = setTimeout(() => setSearch(query.search), REST_MS)
    return () => clearTimeout(t)
  }, [query.search])
  const asked = new URLSearchParams({ ...query, search }).toString()
  const [answer, setAnswer] = useState<{ asked: string; after: State | null; rows: ListedRow[] | null; error?: string } | null>(null)
  useEffect(() => {
    const stop = new AbortController()
    api(`/api/skills?${asked}`, { signal: stop.signal })
      .then((r) => r.json() as Promise<{ skills: ListedRow[] }>)
      .then(
        ({ skills }) => !stop.signal.aborted && setAnswer({ asked, after: status, rows: skills }),
        (e: Error) => !stop.signal.aborted && setAnswer({ asked, after: status, rows: null, error: e.message }),
      )
    return () => stop.abort()
  }, [asked, status])
  const busy = search !== query.search || answer?.asked !== asked || answer.after !== status
  return { rows: answer?.rows ?? null, error: answer?.error, busy }
}

const Problem = ({ id, text }: { id?: string; text: string }) => (
  <p id={id} role="alert" className="flex gap-1.5 py-2 text-destructive">
    <CircleAlert className="mt-0.5 size-4 shrink-0" />
    {text}
  </p>
)

/** One skill. Below 760 px the cells flow: the name and its switch, then the rest on the lines under them. */
function Row({ row }: { row: ListedRow }) {
  const added = isUnsaved(useUnsaved(), row.toggle)
  const on = row.toggle.length ? row.toggle[0].on === added : row.state !== "disabled"
  const flip = () => (added ? unsaved.undo(row.toggle) : row.toggle.forEach(unsaved.add))
  const cell = "px-3.5 py-2.5 align-top max-[760px]:p-0"
  const rest = "max-[760px]:order-3 max-[760px]:text-muted-foreground"
  // A name alone can't tell two copies, or a project's skill, apart.
  const where = row.installedTwice.length > 0 || row.where.scope !== "global"
  return (
    <tr data-id={row.id} className="border-t border-border first:border-t-0 max-[760px]:flex max-[760px]:flex-wrap max-[760px]:gap-x-3 max-[760px]:gap-y-0.5 max-[760px]:px-3.5 max-[760px]:py-3">
      <td className={cn(cell, "wrap-anywhere max-[760px]:basis-[calc(100%-3.5rem)]")}>
        <a href={`#skills/${row.id}`} className="font-mono text-sm font-medium underline-offset-[3px] hover:text-primary hover:underline">
          {row.name}
        </a>
        {where && <span className="block text-xs text-muted-foreground">{row.where.pathDisplay}</span>}
      </td>
      <td className={cn(cell, rest)}>{row.ownerLabel}</td>
      <td className={cn(cell, rest, "text-right whitespace-nowrap tabular-nums")}>
        {fmt(row.tokens)}
        <span className="min-[761px]:hidden"> {WORDS.home.tokens}</span>
      </td>
      <td className={cn(cell, rest, "max-[760px]:basis-full")}>
        {[row.stateLabel, ...row.indicators].join(" · ")}
        {added && <span className="block text-primary">{WORDS.details.added}</span>}
        {row.disableRefused && <span className="block text-xs text-muted-foreground">{row.disableRefused}</span>}
      </td>
      <td className={cn(cell, "text-right max-[760px]:order-2 max-[760px]:ml-auto")}>
        {/* A broken link is neither on nor off; its details offer Remove. */}
        {row.state !== "missing" && <Switch className="mt-0.5" checked={on} disabled={row.toggle.length === 0} aria-label={row.name} onCheckedChange={flip} />}
      </td>
    </tr>
  )
}

function Table({ rows, busy }: { rows: ListedRow[]; busy: boolean }) {
  const head = "px-3.5 py-2.5 text-left font-medium whitespace-nowrap"
  return (
    // Until the new answer is in, the old rows can be read but not switched.
    <div id="skills-table" aria-busy={busy} inert={busy} className={cn("overflow-hidden rounded-lg border border-border bg-card transition-opacity", busy && "opacity-60")}>
      {rows.length === 0 ? (
        <p className="px-3.5 py-6 text-muted-foreground">{W.none}</p>
      ) : (
        <table className="w-full table-fixed text-[13px] max-[760px]:block">
          <thead className="border-b border-border text-muted-foreground max-[760px]:hidden">
            <tr>
              <th className={cn(head, "w-[32%]")}>{W.name}</th>
              <th className={cn(head, "w-[23%]")}>{W.source}</th>
              <th className={cn(head, "w-[86px] text-right")}>{W.tokens}</th>
              <th className={head}>{W.status}</th>
              <th className={cn(head, "w-[62px]")}>
                <span className="sr-only">{WORDS.state.enabled}</span>
              </th>
            </tr>
          </thead>
          <tbody className="max-[760px]:block">
            {rows.map((row) => (
              <Row key={row.id} row={row} />
            ))}
          </tbody>
        </table>
      )}
    </div>
  )
}

function Removed({ removed }: { removed: State["removed"] }) {
  const { act, running } = usePanel()
  const [error, setError] = useState<string | null>(null)
  return (
    <>
      <h2 className="mt-10 mb-3.5 text-[15px] font-semibold">{W.removed}</h2>
      {error && <Problem text={error} />}
      <ul id="removed-skills" className="rounded-lg border border-border bg-card">
        {removed.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 [&+&]:border-t [&+&]:border-border">
            <div className="min-w-0 flex-[1_1_180px]">
              <code className="font-mono text-sm wrap-anywhere">{r.originDisplay}</code>
              <span className="block text-xs text-muted-foreground">
                {WORDS.figure.removed(new Date(r.removedAt).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" }))}
              </span>
            </div>
            <Button
              variant="outline"
              size="sm"
              disabled={running}
              aria-label={`${W.restore} ${r.originDisplay}`}
              onClick={() => (setError(null), act({ action: "skill-restore", backup: r.id }, { ok: W.restore, failed: setError }))}
            >
              {W.restore}
            </Button>
          </li>
        ))}
      </ul>
    </>
  )
}

export function AllSkills({ s }: { s: State }) {
  const [query, setQuery] = useState<Query>({ search: "", state: "", scope: "", sort: "tokens" })
  const set = (key: keyof Query) => (e: { target: { value: string } }) => setQuery((q) => ({ ...q, [key]: e.target.value }))
  // A project folder that is no longer listed has no rows to show.
  const scope = query.scope === "global" || s.projects.includes(query.scope) ? query.scope : ""
  const { rows, error, busy } = useRows({ ...query, scope })
  const removed = useRef<HTMLDivElement>(null)
  // A select is as wide as its longest option; a long folder would push the others out.
  const narrow = "w-[156px] max-[760px]:flex-[1_1_156px] [&_select]:h-[34px] [&_select]:truncate"
  return (
    <section id="page-skills" aria-labelledby="page-title" className="max-w-[980px]">
      <h1 id="page-title" className="text-2xl leading-tight font-semibold">
        {WORDS.page.skills}
      </h1>
      <p className="mt-1 max-w-[62ch] text-muted-foreground">{W.about}</p>
      <div className="mt-7 flex flex-wrap items-center gap-2">
        <div className="relative flex-[1_1_220px] max-[760px]:basis-full">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input id="skills-search" type="search" className="h-[34px] pl-8" placeholder={W.search} aria-label={W.search} autoComplete="off" spellCheck={false} value={query.search} onChange={set("search")} />
        </div>
        <NativeSelect id="skills-state" className={narrow} aria-label={W.show} value={query.state} onChange={set("state")}>
          <NativeSelectOption value="">{W.everything}</NativeSelectOption>
          {Object.entries(WORDS.state).map(([state, label]) => (
            <NativeSelectOption key={state} value={state}>
              {label}
            </NativeSelectOption>
          ))}
        </NativeSelect>
        {s.projects.length > 0 && (
          <NativeSelect id="skills-scope" className={narrow} aria-label={W.folder} value={scope} onChange={set("scope")}>
            <NativeSelectOption value="">{W.everyFolder}</NativeSelectOption>
            <NativeSelectOption value="global">{W.global}</NativeSelectOption>
            {s.projects.map((dir, i) => (
              <NativeSelectOption key={dir} value={dir}>
                {s.projectsDisplay[i]}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        )}
        <NativeSelect id="skills-sort" className={narrow} aria-label={W.sort} value={query.sort} onChange={set("sort")}>
          <NativeSelectOption value="tokens">{W.byTokens}</NativeSelectOption>
          <NativeSelectOption value="name">{W.byName}</NativeSelectOption>
        </NativeSelect>
      </div>
      <div className="flex items-center justify-between gap-3 py-2.5 text-[13px] text-muted-foreground">
        <p id="skills-count" role="status">
          {busy ? WORDS.home.checking : rows && plural(rows.length, WORDS.home.skill)}
        </p>
        {/* The removed skills sit under a list that can be long. */}
        {s.removed.length > 0 && (
          <button type="button" className="underline underline-offset-[3px] hover:text-foreground" onClick={() => removed.current?.scrollIntoView({ block: "start" })}>
            {W.removed} ({s.removed.length})
          </button>
        )}
      </div>
      {error && !busy ? <Problem id="skills-error" text={`${W.failed}: ${error}`} /> : rows ? <Table rows={rows} busy={busy} /> : <Skeleton className="h-64" />}
      {s.removed.length > 0 && (
        <div ref={removed} className="scroll-mt-14">
          <Removed removed={s.removed} />
        </div>
      )}
    </section>
  )
}
