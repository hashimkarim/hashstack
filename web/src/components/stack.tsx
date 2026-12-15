// The Stack tab: one card per category. A choice is drafted in its card (the
// select, or ticks in the checklist); Apply shows the CLI's own dry run of the
// steps and asks before anything runs.
import { useState, type ReactNode } from "react"
import { ChevronRight, CircleAlert, ExternalLink } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import { CompareDialog } from "@/components/compare"
import { CopyButton, CreditLink, PanelHead } from "@/components/panels"
import { UpstreamList, UpstreamProvider, useUpstream } from "@/components/upstream"
import { plural, previewAction, short, type CardSkill, type CardSource, type Category, type Preview, type State } from "@/lib/hashstack"
import { usePanel } from "@/lib/panel"
import { cn } from "@/lib/utils"

/** A card's unsaved choice. */
type Draft = { kind: "preset"; id: string } | { kind: "off" } | { kind: "custom"; picks: string[] }

const sameSet = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x))

function savedDraft(c: Category): Draft {
  if (c.mode === "off") return { kind: "off" }
  if (c.mode === "custom") return { kind: "custom", picks: c.picks }
  return { kind: "preset", id: c.mode.preset }
}

function picksOf(c: Category, d: Draft): string[] {
  if (d.kind === "off") return []
  if (d.kind === "preset") return c.presets.find((p) => p.id === d.id)?.picks ?? []
  return d.picks
}

/** What the select shows: a preset, Custom, or Off. Ticks that match a preset show as that preset, as the CLI derives it. */
function shown(c: Category, d: Draft): string {
  if (d.kind === "off") return "off"
  if (d.kind === "preset") return d.id
  if (!d.picks.length) return "off"
  return c.presets.find((p) => !p.manual.length && sameSet(p.picks, d.picks))?.id ?? "custom"
}

const same = (c: Category, a: Draft, b: Draft) => shown(c, a) === shown(c, b) && (shown(c, a) !== "custom" || sameSet(picksOf(c, a), picksOf(c, b)))

/** Any tick makes the draft Custom; ticking a skill unticks any pick that installs into the same folder. */
function tick(c: Category, d: Draft, ref: string, dir: string, on: boolean): Draft {
  const now = picksOf(c, d)
  if (!on) return { kind: "custom", picks: now.filter((r) => r !== ref) }
  // Every pick is a card skill, so the card knows its folder.
  const dirs = new Map(c.sources.flatMap((s) => (s.kind === "skills-cli" ? s.skills.map((k) => [k.ref, k.dir] as const) : [])))
  return { kind: "custom", picks: [...now.filter((r) => r !== ref && dirs.get(r) !== dir), ref] }
}

/** The one CLI command for a draft: `stack set` for a preset or Off, else `stack pick` with what changed. */
function actionFor(c: Category, d: Draft): { action: string; extra: Record<string, unknown> } {
  const value = shown(c, d)
  if (value !== "custom") return { action: "stack-set", extra: { category: c.id, preset: value } }
  const now = picksOf(c, d)
  return { action: "stack-pick", extra: { category: c.id, add: now.filter((r) => !c.picks.includes(r)), drop: c.picks.filter((r) => !now.includes(r)) } }
}

const STEP_NAMES: [string, string][] = [
  ["unpark", "Unpark"],
  ["park", "Park"],
  ["swap", "Swap"],
  ["install", "Install"],
  ["plugin", "Claude plugin"],
  ["manual", "By hand"],
]

/** The dry run's steps, grouped: what Apply will install, park and unpark. */
export function PlanBody({ p, empty }: { p: Preview; empty: string }) {
  return (
    <>
      {p.ops.length === 0 && empty && <p>{empty}</p>}
      {STEP_NAMES.map(([op, label]) => {
        const lines = p.lines.filter((_, i) => p.ops[i].op === op).map((l) => l.replace(/^(by hand|\w+)\s+/, ""))
        if (!lines.length) return null
        return (
          <div key={op} id={`plan-${op}`} className="text-left">
            <p className="font-medium text-foreground">{label}</p>
            <ul className="list-disc pl-5">
              {lines.map((l) => (
                <li key={l} className="break-words">
                  {/* Wrap at spaces only, so a hyphenated skill name never splits across lines. */}
                  {/* A long path or repo@commit breaks after a slash (anywhere, as a last resort) rather than overflow. */}
                  {l.split(/(\s+)/).map((w, i) =>
                    !w.trim() ? w : w.length > 40 ? <span key={i} className="wrap-anywhere">{w.split(/(?<=\/)/).map((part, j) => <span key={j} className={cn(part.length <= 40 && "whitespace-nowrap")}>{j > 0 && <wbr />}{part}</span>)}</span> : <span key={i} className="whitespace-nowrap">{w}</span>,
                  )}
                </li>
              ))}
            </ul>
          </div>
        )
      })}
      {[...p.warnings, ...p.notices].map((w) => (
        <p key={w} className="flex gap-1.5 text-left text-warn">
          <CircleAlert className="mt-0.5 size-3.5 shrink-0" />
          {w}
        </p>
      ))}
    </>
  )
}

function StateChip({ state }: { state: CardSkill["state"] }) {
  if (state === "installed") return <Badge variant="secondary">Installed</Badge>
  if (state === "parked")
    return (
      <Badge variant="outline" className="text-muted-foreground" title="Moved where no agent reads it; turning it on again is instant">
        Parked
      </Badge>
    )
  if (state === "unmanaged")
    return (
      <Badge variant="outline" className="border-warn/40 text-warn" title="A skill with this folder name is already there, and hashstack didn't install it">
        Not managed
      </Badge>
    )
  return null
}

function Needs({ src }: { src: CardSource }) {
  if (!src.requires.length) return null
  return (
    <ul className="flex flex-col gap-0.5 text-xs text-muted-foreground">
      {src.requires.map((r) => (
        <li key={r.label}>
          Needs: {r.label}
          {r.docs && (
            <>
              {" "}
              <a href={r.docs} target="_blank" rel="noreferrer" className="underline underline-offset-3 hover:text-foreground">
                docs
              </a>
            </>
          )}
        </li>
      ))}
    </ul>
  )
}

function SourceGroup({ c, src, picks, onTick }: { c: Category; src: Extract<CardSource, { kind: "skills-cli" }>; picks: string[]; onTick: (ref: string, dir: string, on: boolean) => void }) {
  const { running } = usePanel()
  const upstream = useUpstream()
  const key = `${c.id}:${src.id}`
  const all = upstream.open(key)
  return (
    <section className="flex flex-col gap-1.5">
      <p className="flex flex-wrap items-center gap-x-1 text-xs text-muted-foreground">
        <span>
          <CreditLink credit={src.credit} /> · {src.licence} ·{" "}
          <span title={src.ref} className="font-mono">
            {short(src.ref)}
          </span>
        </span>
        <button
          type="button"
          id={`show-all-${c.id}-${src.id}`}
          aria-expanded={all}
          onClick={() => upstream.toggle(key, src.id)}
          className="underline underline-offset-3 hover:text-foreground max-sm:basis-full max-sm:text-left sm:ml-auto"
        >
          {all ? "Show curated only" : "Show everything upstream"}
        </button>
      </p>
      <Needs src={src} />
      <ul className="grid gap-x-6 sm:grid-cols-2">
        {src.skills.map((sk) => (
          <li key={sk.ref} id={`skill-${c.id}-${sk.dir}`} data-state={sk.state}>
            <label className="flex min-h-8 cursor-pointer items-center gap-2.5 text-sm has-disabled:cursor-default">
              <Checkbox checked={picks.includes(sk.ref)} disabled={running} onCheckedChange={(v) => onTick(sk.ref, sk.dir, v === true)} aria-label={`${sk.name} from ${src.id}`} />
              <span className="min-w-0 truncate font-mono text-[13px]">{sk.name}</span>
              {sk.licence !== src.licence && <span className="text-xs text-muted-foreground">{sk.licence}</span>}
              {!sk.curated && (
                <Badge variant="outline" className="font-normal text-muted-foreground" title="Not in the curated set: picked from everything the source has at its pin">
                  Upstream
                </Badge>
              )}
              <StateChip state={sk.state} />
            </label>
          </li>
        ))}
      </ul>
      {all && <UpstreamList category={c.id} src={src} picks={picks} onTick={onTick} />}
    </section>
  )
}

function ManualSource({ src, selected }: { src: Extract<CardSource, { kind: "manual" }>; selected: boolean }) {
  return (
    <section className="flex flex-col gap-1.5 rounded-lg border border-dashed border-border px-3 py-2.5 text-xs text-muted-foreground">
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span>
          <CreditLink credit={src.credit} />
          {src.licence && ` · ${src.licence}`}
        </span>
        <Badge variant="outline" className="font-normal text-muted-foreground">
          {selected ? "By hand, in this preset" : "By hand"}
        </Badge>
      </p>
      <p>{src.note}</p>
      <Needs src={src} />
      <div className="flex items-center gap-1">
        <a href={src.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 underline underline-offset-3 hover:text-foreground">
          Install guide <ExternalLink className="size-3" />
        </a>
        <CopyButton text={src.url} label="Copy link" />
      </div>
    </section>
  )
}

function Callout({ children }: { children: ReactNode }) {
  return (
    <div role="note" className="flex gap-2 rounded-lg border border-warn/30 bg-warn/5 px-3 py-2 text-xs text-foreground">
      <CircleAlert className="mt-0.5 size-3.5 shrink-0 text-warn" />
      <div className="flex flex-col gap-1">{children}</div>
    </div>
  )
}

function CategoryCard({ c, s }: { c: Category; s: State }) {
  const { run, confirm, running, fail } = usePanel()
  const saved = savedDraft(c)
  const [draft, setDraft] = useState<Draft>(saved)
  const [comparing, setComparing] = useState(false)

  if (c.comingSoon)
    return (
      <article id={`category-${c.id}`} className="scroll-mt-24 rounded-xl border border-border bg-card px-4 py-3.5">
        <h3 className="flex items-center gap-2 text-sm font-medium">
          {c.title}
          <Badge variant="outline">Coming soon</Badge>
        </h3>
        <p className="mt-0.5 max-w-[62ch] text-sm text-muted-foreground">{c.description}</p>
      </article>
    )

  const value = shown(c, draft)
  const picks = picksOf(c, draft)
  const preset = c.presets.find((p) => p.id === value)
  const dirty = !same(c, draft, saved)
  const refs = new Set(c.sources.flatMap((src) => (src.kind === "skills-cli" ? src.skills.map((sk) => sk.ref) : [])))
  const warnings = s.stack.conflicts.filter((w) => w.refs.some((r) => refs.has(r)))
  const manualNow = new Set(preset?.manual ?? [])

  /** Previews a choice with the CLI's dry run, asks, then applies it: the draft's, or a preset picked in Compare. */
  async function apply(d: Draft = draft) {
    const { action, extra } = actionFor(c, d)
    const v = shown(c, d)
    let plan: Preview
    try {
      plan = await previewAction({ action, ...extra })
    } catch (err) {
      return fail(`Couldn't preview the change: ${(err as Error).message}`)
    }
    const ok = await confirm({
      title: `Apply ${c.title}: ${v === "custom" ? "Custom" : v === "off" ? "Off" : c.presets.find((p) => p.id === v)?.title}?`,
      body: <PlanBody p={plan} empty="Nothing to install or park; only your choice is saved." />,
      ok: "Apply",
    })
    if (ok != null) await run(action, null, extra)
  }

  return (
    <article id={`category-${c.id}`} aria-labelledby={`category-${c.id}-title`} className="scroll-mt-24 overflow-hidden rounded-xl border border-border bg-card">
      <div className="flex flex-wrap items-start gap-x-6 gap-y-3 px-4 pt-3.5 pb-3">
        <div className="min-w-0 flex-1 basis-64">
          <h3 id={`category-${c.id}-title`} className="text-sm font-medium">
            {c.title}
          </h3>
          <p className="mt-0.5 max-w-[60ch] text-sm text-muted-foreground">{c.description}</p>
        </div>
        <div className="flex w-full flex-col gap-1.5 sm:w-80">
          <NativeSelect
            id={`preset-${c.id}`}
            aria-label={`${c.title} preset`}
            value={value}
            disabled={running}
            onChange={(e) => setDraft(e.target.value === "off" ? { kind: "off" } : { kind: "preset", id: e.target.value })}
            className="w-full"
          >
            {c.presets.map((p) => (
              <NativeSelectOption key={p.id} value={p.id}>
                {p.recommended ? `${p.title} (recommended)` : p.title}
              </NativeSelectOption>
            ))}
            {value === "custom" && (
              <NativeSelectOption value="custom" disabled>
                Custom
              </NativeSelectOption>
            )}
            <NativeSelectOption value="off">Off</NativeSelectOption>
          </NativeSelect>
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
            {preset?.recommended && <Badge variant="secondary">Recommended</Badge>}
            {value === "custom" ? `Custom: ${plural(picks.length, "skill")}` : value === "off" ? "Nothing installed from here" : plural(picks.length, "skill")}
            {c.presets.length > 1 && (
              <button type="button" id={`compare-${c.id}`} onClick={() => setComparing(true)} className="ml-auto underline underline-offset-3 hover:text-foreground">
                Compare presets
              </button>
            )}
          </p>
        </div>
      </div>

      <div className="flex flex-col gap-3 px-4 pb-4">
        {preset?.check && (
          <Collapsible className="group/check">
            <CollapsibleTrigger className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
              <ChevronRight className="size-3.5 transition-transform group-data-[state=open]/check:rotate-90" />
              About this preset
            </CollapsibleTrigger>
            <CollapsibleContent className="mt-1.5 border-l border-border pl-4 text-xs text-muted-foreground">
              <p>{preset.check.note}</p>
              <p className="mt-1">Checked {preset.check.date}.</p>
            </CollapsibleContent>
          </Collapsible>
        )}
        {(c.pairs.length > 0 || warnings.length > 0) && (
          <Callout>
            {c.pairs.map((p) => (
              <p key={p.refs.join()}>{p.why} Ticking one unticks the other.</p>
            ))}
            {warnings.map((w) => (
              <p key={w.refs.join() + w.why}>{w.why}</p>
            ))}
          </Callout>
        )}
        {c.sources.map((src) =>
          src.kind === "skills-cli" ? (
            <SourceGroup key={src.id} c={c} src={src} picks={picks} onTick={(ref, dir, on) => setDraft(tick(c, draft, ref, dir, on))} />
          ) : (
            <ManualSource key={src.id} src={src} selected={manualNow.has(src.id)} />
          ),
        )}
        {c.listed.map((l) => (
          <p key={l.url} className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground/70">
            <Badge variant="outline" className="font-normal text-muted-foreground/70">
              Listed
            </Badge>
            <a href={l.url} target="_blank" rel="noreferrer" className="font-medium underline-offset-3 hover:underline">
              {l.title}
            </a>
            <span>{l.note}</span>
          </p>
        ))}
      </div>

      {dirty && (
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border bg-muted/40 px-4 py-2.5">
          <span className="mr-auto text-xs text-muted-foreground">Not applied yet</span>
          <Button variant="ghost" size="sm" onClick={() => setDraft(saved)} disabled={running}>
            Reset
          </Button>
          <Button id={`apply-${c.id}`} size="sm" onClick={() => apply()} disabled={running}>
            Apply
          </Button>
        </div>
      )}
      {comparing && <CompareDialog c={c} projects={s.projects} onUse={(id) => apply({ kind: "preset", id })} onClose={() => setComparing(false)} />}
    </article>
  )
}

export function StackPanel({ s }: { s: State }) {
  const { run, confirm, running, fail } = usePanel()
  const { plan, notices } = s.stack

  async function applyPending() {
    let p: Preview
    try {
      p = await previewAction({ action: "stack-apply" })
    } catch (err) {
      return fail(`Couldn't preview the steps: ${(err as Error).message}`)
    }
    if ((await confirm({ title: "Make the disk match your choices?", body: <PlanBody p={p} empty="Nothing left to do." />, ok: "Apply" })) != null) await run("stack-apply")
  }

  return (
    <UpstreamProvider>
      <PanelHead
        title="Stack"
        hint="Skills by kind of work. Pick a preset, tick single skills, or leave a category off. A skill you turn off is parked, so turning it on again is instant."
      />
      {(plan.ops.length > 0 || notices.length > 0) && (
        <div id="stack-pending" className="mb-4">
          <Callout>
            {plan.ops.length > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                <span className="flex-1">{plural(plan.ops.length, "step")} would make the disk match your saved choices.</span>
                <Button size="xs" variant="outline" onClick={applyPending} disabled={running}>
                  Apply now
                </Button>
              </div>
            )}
            {notices.map((n) => (
              <p key={n} className={cn("text-muted-foreground")}>
                {n}
              </p>
            ))}
          </Callout>
        </div>
      )}
      <div id="stack" className="flex flex-col gap-4">
        {/* Keyed by the saved choice too, so a reload with a new one starts a fresh draft. */}
        {s.stack.categories.map((c) => (
          <CategoryCard key={`${c.id}:${JSON.stringify([c.mode, c.picks])}`} c={c} s={s} />
        ))}
      </div>
    </UpstreamProvider>
  )
}
