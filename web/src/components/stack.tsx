// The Stack tab: one card per category. A choice is drafted in its card (the
// select, or the switches in the checklist); Apply shows the CLI's own dry run of the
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
import { plural, previewAction, short } from "@/lib/hashstack"
import type { CardSkill, CardSource, Category, Choice, Intent, Preview, State } from "../../../src/contract.ts"
import { WORDS } from "../../../src/words.ts"
import { displayMode, picksOf, sameSet, toggle, type Presets } from "../../../src/selection.ts"
import { usePanel } from "@/lib/panel"
import { cn } from "@/lib/utils"

/** The selection rules the CLI applies, so a draft displays and ticks exactly as the saved choice will. */
const presetsOf = (c: Category): Presets => ({ presets: Object.fromEntries(c.presets.map((p) => [p.id, p])) })

/** What the select shows: a preset's id, "ownMix" or "off". */
const shown = (c: Category, d: Choice): string => {
  const m = displayMode(d, presetsOf(c))
  return typeof m === "object" ? m.preset : m
}

function savedDraft(c: Category): Choice {
  if (c.mode === "off") return "off"
  if (c.mode === "ownMix") return { ownMix: c.picks }
  return { preset: c.mode.preset }
}

const same = (c: Category, a: Choice, b: Choice) =>
  shown(c, a) === shown(c, b) && (shown(c, a) !== "ownMix" || sameSet(picksOf(a, presetsOf(c)), picksOf(b, presetsOf(c))))

/** The one CLI command for a draft: `stack set` for a preset or Off, else one batch of skill switches, disables first. */
function actionFor(c: Category, d: Choice): { action: string; extra: Record<string, unknown> } {
  const value = shown(c, d)
  if (value !== "ownMix") return { action: "stack-set", extra: { category: c.id, preset: value } }
  const now = picksOf(d, presetsOf(c))
  const skill = (ref: string, on: boolean): Intent => ({ kind: "skill", category: c.id, ref, on })
  const intents = [...c.picks.filter((r) => !now.includes(r)).map((r) => skill(r, false)), ...now.filter((r) => !c.picks.includes(r)).map((r) => skill(r, true))]
  return { action: "changes-apply", extra: { intents } }
}

/** The dry run's steps, grouped: what Apply will install, disable and enable. */
export function PlanBody({ p, empty }: { p: Preview; empty: string }) {
  return (
    <>
      {p.ops.length === 0 && empty && <p>{empty}</p>}
      {p.order.map((op) => {
        const lines = p.steps.filter((x) => x.op === op).map((x) => x.text)
        if (!lines.length) return null
        return (
          <div key={op} id={`plan-${op}`} className="text-left">
            <p className="font-medium text-foreground">{WORDS.step[op]}</p>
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
  if (state === "enabled") return <Badge variant="secondary">{WORDS.card.enabled}</Badge>
  if (state === "disabled")
    return (
      <Badge variant="outline" className="text-muted-foreground" title="Moved where no agent reads it; enabling it again is instant">
        {WORDS.card.disabled}
      </Badge>
    )
  if (state === "outsideHashstack")
    return (
      <Badge variant="outline" className="border-warn/40 text-warn" title="A skill with this folder name is already there, and hashstack didn't install it">
        {WORDS.card.outsideHashstack}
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

function SourceGroup({ c, src, picks, onTick }: { c: Category; src: Extract<CardSource, { kind: "skills-cli" }>; picks: string[]; onTick: (ref: string, on: boolean) => void }) {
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
          {all ? "Show curated only" : "Show everything this source offers"}
        </button>
      </p>
      <Needs src={src} />
      <ul className="grid gap-x-6 sm:grid-cols-2">
        {src.skills.map((sk) => (
          <li key={sk.ref} id={`skill-${c.id}-${sk.dir}`} data-state={sk.state}>
            <label className="flex min-h-8 cursor-pointer items-center gap-2.5 text-sm has-disabled:cursor-default">
              <Checkbox checked={picks.includes(sk.ref)} disabled={running} onCheckedChange={(v) => onTick(sk.ref, v === true)} aria-label={`${sk.name} from ${src.id}`} />
              <span className="min-w-0 truncate font-mono text-[13px]">{sk.name}</span>
              {sk.licence !== src.licence && <span className="text-xs text-muted-foreground">{sk.licence}</span>}
              {!sk.curated && (
                <Badge variant="outline" className="font-normal text-muted-foreground" title="Not in the curated set: chosen from everything this source offers at its tested version">
                  Not curated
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
          {selected ? "Set up by hand, in this choice" : "Set up by hand"}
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
  const [draft, setDraft] = useState<Choice>(saved)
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
  const picks = picksOf(draft, presetsOf(c))
  const preset = c.presets.find((p) => p.id === value)
  const dirty = !same(c, draft, saved)
  const refs = new Set(c.sources.flatMap((src) => (src.kind === "skills-cli" ? src.skills.map((sk) => sk.ref) : [])))
  const warnings = s.stack.conflicts.filter((w) => w.refs.some((r) => refs.has(r)))
  const manualNow = new Set(preset?.manual ?? [])

  /** Previews a choice with the CLI's dry run, asks, then applies it: the draft's, or a preset picked in Compare. */
  async function apply(d: Choice = draft) {
    const { action, extra } = actionFor(c, d)
    const v = shown(c, d)
    let plan: Preview
    try {
      plan = await previewAction({ action, ...extra })
    } catch (err) {
      return fail(`Couldn't preview the change: ${(err as Error).message}`)
    }
    const ok = await confirm({
      title: `Apply ${c.title}: ${v === "ownMix" ? WORDS.mode.ownMix : v === "off" ? WORDS.mode.off : c.presets.find((p) => p.id === v)?.title}?`,
      body: <PlanBody p={plan} empty="Nothing to install or disable; only your choice is saved." />,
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
            aria-label={`${c.title} choice`}
            value={value}
            disabled={running}
            onChange={(e) => setDraft(e.target.value === "off" ? "off" : { preset: e.target.value })}
            className="w-full"
          >
            {c.presets.map((p) => (
              <NativeSelectOption key={p.id} value={p.id}>
                {p.recommended ? `${p.title} (recommended)` : p.title}
              </NativeSelectOption>
            ))}
            {value === "ownMix" && (
              <NativeSelectOption value="ownMix" disabled>
                {WORDS.mode.ownMix}
              </NativeSelectOption>
            )}
            <NativeSelectOption value="off">{WORDS.mode.off}</NativeSelectOption>
          </NativeSelect>
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
            {preset?.recommended && <Badge variant="secondary">Recommended</Badge>}
            {value === "ownMix" ? `${WORDS.mode.ownMix}: ${plural(picks.length, "skill")}` : value === "off" ? "Nothing installed from here" : plural(picks.length, "skill")}
            {c.presets.length > 1 && (
              <button type="button" id={`compare-${c.id}`} onClick={() => setComparing(true)} className="ml-auto underline underline-offset-3 hover:text-foreground">
                Compare choices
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
              About this choice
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
              <p key={p.refs.join()}>{p.why} {WORDS.conflict.samePlace}: enabling one disables the other.</p>
            ))}
            {warnings.map((w) => (
              <p key={w.refs.join() + w.why}>{w.why}</p>
            ))}
          </Callout>
        )}
        {c.sources.map((src) =>
          src.kind === "skills-cli" ? (
            <SourceGroup key={src.id} c={c} src={src} picks={picks} onTick={(ref, on) => setDraft(toggle(draft, presetsOf(c), ref, on))} />
          ) : (
            <ManualSource key={src.id} src={src} selected={manualNow.has(src.id)} />
          ),
        )}
        {c.listed.map((l) => (
          <p key={l.url} className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground/70">
            <Badge variant="outline" className="font-normal text-muted-foreground/70">
              Also worth knowing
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
          <span className="mr-auto text-xs text-muted-foreground">Unsaved changes</span>
          <Button variant="ghost" size="sm" onClick={() => setDraft(saved)} disabled={running}>
            Reset
          </Button>
          <Button id={`apply-${c.id}`} size="sm" onClick={() => apply()} disabled={running}>
            Apply
          </Button>
        </div>
      )}
      {comparing && <CompareDialog c={c} projects={s.projects} onUse={(id) => apply({ preset: id })} onClose={() => setComparing(false)} />}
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
        hint="Skills by kind of work. Pick one of a category's choices, pick your own skills, or leave it off. A skill you disable is kept where no agent reads it, so enabling it again is instant."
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
