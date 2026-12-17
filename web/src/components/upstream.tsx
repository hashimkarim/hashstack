// Show everything upstream: every skill a source has at its pinned commit,
// listed by the pinned skills CLI, fetched once (the CLI caches it) and
// ticked like the curated ones. Descriptions come from upstream and are only
// ever shown as plain text.
import { createContext, useCallback, useContext, useState, type ReactNode } from "react"
import { CircleAlert, LoaderCircle } from "lucide-react"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { short, upstream } from "@/lib/hashstack"
import type { CardSource, SourceListing } from "../../../src/contract.ts"
import { usePanel } from "@/lib/panel"

type Entry = { state: "loading" } | { state: "done"; listing: SourceListing } | { state: "error"; message: string }
type Upstream = { open: (key: string) => boolean; entry: (source: string) => Entry | undefined; toggle: (key: string, source: string) => void }

const Ctx = createContext<Upstream | null>(null)
export const useUpstream = () => useContext(Ctx)!

/** Which lists are open (per card and source) and each source's listing, kept across reloads of the state. */
export function UpstreamProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState<Set<string>>(new Set())
  const [entries, setEntries] = useState<Record<string, Entry>>({})
  const load = useCallback(async (source: string) => {
    setEntries((e) => ({ ...e, [source]: { state: "loading" } }))
    try {
      const listing = await upstream(source)
      setEntries((e) => ({ ...e, [source]: { state: "done", listing } }))
    } catch (err) {
      setEntries((e) => ({ ...e, [source]: { state: "error", message: (err as Error).message } }))
    }
  }, [])
  const toggle = (key: string, source: string) => {
    const next = new Set(open)
    if (next.has(key)) next.delete(key)
    else {
      next.add(key)
      if (!entries[source] || entries[source].state === "error") void load(source)
    }
    setOpen(next)
  }
  return <Ctx.Provider value={{ open: (k) => open.has(k), entry: (s) => entries[s], toggle }}>{children}</Ctx.Provider>
}

type Src = Extract<CardSource, { kind: "skills-cli" }>

/** The rest of a source's listing: what the curated checklist above doesn't already show. */
export function UpstreamList({ category, src, picks, onTick }: { category: string; src: Src; picks: string[]; onTick: (ref: string, on: boolean) => void }) {
  const { running } = usePanel()
  const entry = useUpstream().entry(src.id)
  const [filter, setFilter] = useState("")
  const id = `upstream-${category}-${src.id}`

  if (!entry || entry.state === "loading")
    return (
      <p id={id} className="flex items-center gap-2 text-xs text-muted-foreground" role="status">
        <LoaderCircle className="size-3.5 animate-spin" />
        Listing every skill at <span className="font-mono">{short(src.ref)}</span>…
      </p>
    )
  const failed = entry.state === "error" ? entry.message : entry.listing.state === "failed" ? entry.listing.error : null
  if (failed)
    return (
      <p id={id} className="flex gap-1.5 text-xs text-warn">
        <CircleAlert className="mt-0.5 size-3.5 shrink-0" />
        <span>Couldn't list everything in {src.repo}: {failed}. The curated skills above still work.</span>
      </p>
    )
  const shown = new Set(src.skills.map((sk) => sk.name))
  const rest = entry.state === "done" ? entry.listing.skills.filter((sk) => !shown.has(sk.name)) : []
  if (!rest.length)
    return (
      <p id={id} className="text-xs text-muted-foreground">
        Nothing else at this pin: the curated skills are all there is.
      </p>
    )
  const q = filter.trim().toLowerCase()
  const hits = q ? rest.filter((sk) => sk.name.toLowerCase().includes(q) || sk.description.toLowerCase().includes(q)) : rest
  return (
    <div id={id} className="flex flex-col gap-2 rounded-lg border border-border bg-muted/30 p-2.5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <p className="flex-1 basis-56 text-xs text-muted-foreground">
          {rest.length} more at <span className="font-mono">{short(src.ref)}</span>, not curated: check one before you rely on it.
        </p>
        <Input
          aria-label={`Filter ${src.id}'s skills`}
          placeholder="Filter"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          className="h-7 w-full text-xs sm:w-48"
          spellCheck={false}
        />
      </div>
      <ul className="flex max-h-80 flex-col overflow-y-auto pr-1">
        {hits.map((sk) => {
          const ref = `${src.id}:${sk.name}`
          return (
            <li key={sk.name} id={`upstream-skill-${category}-${sk.dir}`}>
              <label className="flex cursor-pointer items-start gap-2.5 rounded-md px-1 py-1.5 hover:bg-muted/60 has-disabled:cursor-default">
                <Checkbox className="mt-0.5" checked={picks.includes(ref)} disabled={running} onCheckedChange={(v) => onTick(ref, v === true)} aria-label={`${sk.name} from ${src.id}`} />
                <span className="flex min-w-0 flex-col">
                  <span className="truncate font-mono text-[13px]">{sk.name}</span>
                  {sk.description && <span className="line-clamp-2 text-xs text-muted-foreground" title={sk.description}>{sk.description}</span>}
                </span>
              </label>
            </li>
          )
        })}
        {!hits.length && <li className="px-1 py-1.5 text-xs text-muted-foreground">No skill matches “{filter}”.</li>}
      </ul>
    </div>
  )
}
