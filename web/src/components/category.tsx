// A category's page: one question and a calm list of choices, then its skills
// by source, one switch each. Every choice and switch goes to Unsaved changes;
// nothing is sent here. What a choice needs comes from `health`, so it fills
// in after first paint.
import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react"
import { CircleAlert } from "lucide-react"
import { CompareDialog } from "@/components/compare"
import { SkillRow, type Note } from "@/components/skill-row"
import { Button } from "@/components/ui/button"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { choiceOf, choose, enableShown, isOn, switchSkill, switchSource, willBeOn } from "@/lib/category"
import { plural, upstream } from "@/lib/hashstack"
import { useHealth, usePanel, useStatus } from "@/lib/panel"
import { isUnsaved, unsaved, useUnsaved } from "@/lib/unsaved"
import { cn } from "@/lib/utils"
import type { CardSkill, CardSource, Category, ConflictView, Fix, Health, Intent, NeedResult, Preset, Requirement, SourceListing, State } from "../../../src/contract.ts"
import { lowerArticle, WORDS } from "../../../src/words.ts"

const W = WORDS.category
const CARD = "rounded-lg border border-border bg-card"
type SkillsSource = Extract<CardSource, { kind: "skills-cli" }>

// ---------------------------------------------------------------- needs

/** What a requirement reads: health's sentence, or until it answers just what is needed. */
export function Need({ of, needs }: { of: Requirement; needs: NeedResult[] | undefined }) {
  const n = needs?.find((x) => x.label === of.label)
  const yours = n && n.state !== "met" && !n.installs
  return (
    <p data-need={n?.state} className="flex items-baseline gap-2 text-[13px] text-muted-foreground">
      <span
        aria-hidden="true"
        className={cn("size-2 flex-none rounded-full border-[1.5px]", n?.state === "met" ? "border-ok bg-ok" : n?.state === "notFound" && yours ? "border-warn bg-warn" : "border-muted-foreground")}
      />
      <span className="min-w-0 wrap-anywhere">
        <span className="pr-2">{n?.line ?? WORDS.needLine.bare(lowerArticle(of.label))}</span>
        {yours && n.docs && (
          <a href={n.docs} target="_blank" rel="noreferrer" className="whitespace-nowrap text-primary underline-offset-3 hover:underline">
            {W.howTo}
          </a>
        )}
      </span>
    </p>
  )
}

// ---------------------------------------------------------------- the choices

type To = Category["mode"]
const keyOf = (to: To) => (typeof to === "string" ? to : `preset:${to.preset}`)

function ChoiceRow(props: { to: To; title: string; say: string; facts?: string; recommended?: boolean; selected: boolean; saved: boolean; changed: boolean; children?: ReactNode }) {
  const { to, title, say, facts, recommended, selected, saved, changed, children } = props
  const id = `choice-${keyOf(to).replace(":", "-")}`
  return (
    <div className={cn(CARD, "relative grid grid-cols-[18px_minmax(0,1fr)] gap-x-3.5 px-5 py-4 hover:border-input max-[760px]:px-4 max-[760px]:py-3.5", selected && "border-primary bg-primary/7 hover:border-primary")}>
      <RadioGroupItem id={id} value={keyOf(to)} className="mt-[3px] size-[18px] border-muted-foreground/60" aria-describedby={`${id}-say`} />
      <div className="min-w-0">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
          {/* The label covers the whole card, so a press anywhere on it chooses. */}
          <label htmlFor={id} className="cursor-pointer text-[15px] font-semibold after:absolute after:inset-0 after:content-['']">
            {title}
          </label>
          {recommended && <span className="text-[13px] font-medium text-ok">{W.recommended}</span>}
          {changed && selected && <span className="text-[13px] font-medium text-primary">{W.unsaved}</span>}
          {changed && saved && to !== "off" && <span className="text-[13px] text-muted-foreground">{W.inUse}</span>}
        </div>
        <p id={`${id}-say`} className="mt-0.5 text-muted-foreground">
          {say}
        </p>
        {facts && <p className="mt-0.5 text-[13px] text-muted-foreground tabular-nums">{facts}</p>}
        {/* Over the label's cover, so a docs link in here can be pressed. */}
        {children && <div className="mt-1.5 flex flex-col gap-1 [&_a]:relative [&_a]:z-10">{children}</div>}
      </div>
    </div>
  )
}

const factsOf = (p: Preset) =>
  [plural(p.picks.length, WORDS.home.skill), p.tokens && WORDS.figure.tokens(p.tokens.value, p.tokens.exact)].filter(Boolean).join(" · ")

/** A category's choices. `labelledBy` is the id of the question they answer; without `pickOwn` there is no "Pick my own" (setup has no skill list to pick from). */
export function Choices({ c, needs, labelledBy = "question", pickOwn = true }: { c: Category; needs: NeedResult[] | undefined; labelledBy?: string; pickOwn?: boolean }) {
  const intents = useUnsaved()
  const { running } = usePanel()
  const selected = choiceOf(c, intents)
  const all: To[] = [...c.presets.map((p) => ({ preset: p.id })), "ownMix", "off"]
  const row = (to: To) => ({ to, selected: keyOf(to) === keyOf(selected), saved: keyOf(to) === keyOf(c.mode), changed: keyOf(selected) !== keyOf(c.mode) })
  return (
    <RadioGroup id="choices" aria-labelledby={labelledBy} value={keyOf(selected)} disabled={running} onValueChange={(v) => choose(c, all.find((to) => keyOf(to) === v)!, intents)}>
      {c.presets.map((p) => (
        <ChoiceRow key={p.id} {...row({ preset: p.id })} title={p.title} say={p.about} facts={factsOf(p)} recommended={p.recommended}>
          {p.requires.length > 0 && p.requires.map((r) => <Need key={r.label} of={r} needs={needs} />)}
        </ChoiceRow>
      ))}
      {pickOwn && <ChoiceRow {...row("ownMix")} title={WORDS.ui.pickMyOwn} say={W.ownMixSay} />}
      <ChoiceRow {...row("off")} title={WORDS.mode.off} say={WORDS.figure.nothingFrom(c.title)} />
    </RadioGroup>
  )
}

// ---------------------------------------------------------------- the skills, by source

/** A fix that is a batch of changes goes to Unsaved changes like any switch. */
function fixOf(fix: Fix | null | undefined, pending: readonly Intent[]): Note["fix"] {
  if (!fix || !("action" in fix) || fix.action !== "changes-apply") return undefined
  const add = fix.body.intents as Intent[]
  const there = (x: Intent) => isUnsaved(pending, [x])
  return { label: fix.label, done: add.every(there), run: () => unsaved.set([...pending, ...add.filter((x) => !there(x))]) }
}

/** What to know about a skill, worst first: what it can't be on with (while it is on), then where it stands. */
function notesOf(c: Category, skill: CardSkill, conflicts: ConflictView[], intents: readonly Intent[]): Note[] {
  const others = (refs: string[]) => refs.filter((r) => r !== skill.ref).join(", ")
  const on = (ref: string) => {
    const x = c.sources.flatMap((s) => ("skills" in s ? s.skills : [])).find((y) => y.ref === ref)
    return x !== undefined && willBeOn(c, x, intents)
  }
  const byHand = skill.state === "disabled" && c.picks.includes(skill.ref)
  return [
    ...conflicts.filter((x) => x.refs.includes(skill.ref) && willBeOn(c, skill, intents)).map((x): Note => ({ text: x.kind === "samePlace" ? WORDS.figure.notBoth(others(x.refs)) : `${x.label}: ${x.plugin ?? others(x.refs)}. ${x.why}`, warn: true, fix: fixOf(x.fix, intents) })),
    ...c.pairs.filter((x) => x.refs.includes(skill.ref) && x.refs.every(on)).map((x): Note => ({ text: WORDS.figure.notBoth(others(x.refs)), warn: true, fix: fixOf(x.keep[skill.ref], intents) })),
    ...(skill.state === "outsideHashstack" ? [{ text: WORDS.card.outsideHashstack }] : []),
    ...(byHand ? [{ text: WORDS.row.disabledByHand }] : []),
    ...(skill.installedTwice.length ? [{ text: WORDS.row.installedTwice, warn: true }] : []),
    ...(skill.updateAvailable ? [{ text: WORDS.row.updateAvailable }] : []),
    ...(skill.similar.length ? [{ text: WORDS.figure.similar(skill.similar.map((x) => x.name).join(", ")) }] : []),
  ]
}

/** A skill the source's whole listing has and the page doesn't: nothing is known to be on disk for it. */
const unlisted = (c: Category, s: SkillsSource, x: SourceListing["skills"][number]): CardSkill => {
  const ref = `${s.id}:${x.name}`
  return {
    ref, name: x.name, dir: x.dir, licence: s.licence, credit: s.credit, state: "notInstalled", curated: false, id: null, description: x.description || null, summary: null, tokens: null,
    updateAvailable: null, similar: [], installedTwice: [], toggle: [{ kind: "skill", category: c.id, ref, on: true }],
  }
}

function Source({ c, s, needs, conflicts, reading, unread }: { c: Category; s: SkillsSource; needs: NeedResult[] | undefined; conflicts: ConflictView[]; reading: boolean; unread: boolean }) {
  const intents = useUnsaved()
  const { running } = usePanel()
  const [open, setOpen] = useState(false)
  const [listing, setListing] = useState<SourceListing | "failed" | null>(null)
  const allOn = intents.some((x) => x.kind === "source" && x.category === c.id && x.source === s.id && x.on)
  const wanted = !reading && listing === null && (open || allOn)
  // Asked when the list is opened, or when an unsaved change takes the whole source.
  useEffect(() => {
    if (!wanted) return
    let stale = false
    upstream(s.id).then(
      (l) => !stale && setListing(l.state === "failed" ? "failed" : l),
      () => !stale && setListing("failed"),
    )
    return () => {
      stale = true
    }
  }, [wanted, s.id])
  const more = listing && listing !== "failed" ? listing.skills.filter((x) => !s.skills.some((y) => y.name === x.name)).map((x) => unlisted(c, s, x)) : []
  const all = [...s.skills, ...more]
  const on = all.filter((x) => willBeOn(c, x, intents)).length
  // Enable all takes only what can be seen: everything once the whole list is open.
  const whole = open && more.length > 0
  const shown = whole ? all : s.skills
  const row = (x: CardSkill) => (
    <SkillRow
      key={x.ref}
      name={x.name}
      href={`#cat-${c.id}/${x.id ?? x.ref}`}
      text={x.summary ?? x.description}
      on={willBeOn(c, x, intents)}
      unsaved={willBeOn(c, x, intents) !== isOn(c, x)}
      notes={notesOf(c, x, conflicts, intents)}
      onSwitch={(next) => switchSkill(c, x, next, intents)}
    />
  )
  return (
    <section id={`source-${s.id}`} aria-labelledby={`source-${s.id}-title`} className={cn(CARD, "mt-4")}>
      <header className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 px-5 py-4 max-[760px]:px-4">
        <div className="min-w-[200px] flex-1">
          <h3 id={`source-${s.id}-title`} className="text-[15px] font-semibold wrap-anywhere">
            {s.repo}
          </h3>
          <p className="mt-0.5 text-[13px] text-muted-foreground tabular-nums">{WORDS.figure.enabled(on, all.length)}</p>
          {reading && (
            <p role="status" className="mt-0.5 text-[13px] text-muted-foreground">
              {W.reading}
            </p>
          )}
          {unread && <p className="mt-0.5 text-[13px] text-warn">{W.unread}</p>}
          {/* Once a skill is on, what it needs matters here too; met needs stay with the choices above. */}
          {on > 0 && needs && s.requires.filter((r) => needs.find((n) => n.label === r.label)?.state !== "met").map((r) => <Need key={r.label} of={r} needs={needs} />)}
        </div>
        <div className="-mx-2 flex">
          <Button variant="ghost" size="sm" className="text-primary" disabled={running || shown.every((x) => willBeOn(c, x, intents))} onClick={() => (whole ? switchSource(c, s.id, true, intents) : enableShown(c, s.id, s.skills, intents))}>
            {WORDS.verb.enableAll}
          </Button>
          <Button variant="ghost" size="sm" className="text-primary" disabled={running || on === 0} onClick={() => switchSource(c, s.id, false, intents)}>
            {WORDS.verb.disableAll}
          </Button>
        </div>
      </header>
      <ul className="border-t border-border">{s.skills.map(row)}</ul>
      <details className="border-t border-border" onToggle={(e) => setOpen(e.currentTarget.open)}>
        <summary className="w-max cursor-pointer px-5 py-3 text-[13px] text-primary max-[760px]:px-4">{W.everything}</summary>
        {open &&
          (more.length ? (
            <ul className="border-t border-border">{more.map(row)}</ul>
          ) : (
            <p role="status" className="px-5 pb-4 text-[13px] text-muted-foreground max-[760px]:px-4">
              {listing === null ? W.reading : listing === "failed" ? W.unread : W.nothingElse}
            </p>
          ))}
      </details>
    </section>
  )
}

/** A source you set up yourself: what to do, and where it says how. */
const ByHand = ({ s }: { s: Extract<CardSource, { kind: "manual" }> }) => (
  <section className={cn(CARD, "mt-4 px-5 py-4 max-[760px]:px-4")}>
    <h3 className="text-[15px] font-semibold">{s.id}</h3>
    <p className="mt-0.5 text-[13px] text-muted-foreground">{WORDS.step.manual}</p>
    <p className="mt-2 max-w-[66ch] text-[13.5px] text-muted-foreground">
      {s.note}{" "}
      <a href={s.url} target="_blank" rel="noreferrer" className="whitespace-nowrap text-primary underline-offset-3 hover:underline">
        {W.howTo}
      </a>
    </p>
  </section>
)

/** Sources asked for their listing while this window is open: each once, even when it couldn't be read; and the one being read, whichever page asked. */
const asked = new Set<string>()
let readingNow: string | null = null
const readers = new Set<() => void>()
const onReading = (l: () => void) => {
  readers.add(l)
  return () => readers.delete(l)
}
function setReading(id: string | null) {
  readingNow = id
  for (const l of readers) l()
}
/**
 * Reads the listing of each source here that isn't cached, one at a time, and
 * re-reads the status after each, so its descriptions fill in. Returns the
 * sources still to answer.
 */
export function useListings(sources: CardSource[]): string[] {
  const { reload } = useStatus()
  const now = useSyncExternalStore(onReading, () => readingNow)
  const missing = sources.filter((s) => s.listing === "notCached").map((s) => s.id)
  const next = missing.find((id) => !asked.has(id))
  useEffect(() => {
    if (readingNow !== null || next === undefined) return
    asked.add(next)
    setReading(next)
    upstream(next)
      .then((l) => (l.state === "failed" ? null : reload()))
      .catch(() => null)
      .finally(() => setReading(null))
  }, [now, next, reload])
  return missing.filter((id) => id === now || !asked.has(id))
}

function Skills({ s: state, c, health }: { s: State; c: Category; health: Health | null }) {
  const reading = useListings(c.sources)
  const conflicts = [...state.stack.conflicts, ...(health?.plugins.state === "ok" ? health.plugins.conflicts : [])]
  return (
    <section aria-labelledby="skills-title">
      <div className="mt-10 flex flex-wrap items-baseline justify-between gap-x-4">
        <h2 id="skills-title" className="text-base font-semibold">
          {W.skills}
        </h2>
        <p className="text-[13px] text-muted-foreground">{W.skillsNote}</p>
      </div>
      {c.sources.map((s) =>
        s.kind === "manual" ? (
          <ByHand key={s.id} s={s} />
        ) : (
          <Source key={s.id} c={c} s={s} needs={health?.needs} conflicts={conflicts} reading={reading.includes(s.id)} unread={s.listing === "notCached" && !reading.includes(s.id)} />
        ),
      )}
    </section>
  )
}

export function CategoryPage({ s, c }: { s: State; c: Category }) {
  const { health, error } = useHealth()
  const [comparing, setComparing] = useState(false)
  return (
    <section id={`page-cat-${c.id}`} aria-labelledby="page-title" className="max-w-[980px]">
      <h1 id="page-title" className="text-2xl leading-tight font-semibold">
        {c.title}
      </h1>
      <p className="mt-1 max-w-[66ch] text-muted-foreground">{c.description}</p>
      {c.comingSoon ? (
        <p className={cn(CARD, "mt-8 px-5 py-4 text-muted-foreground")}>{WORDS.home.comingLater}</p>
      ) : (
        <>
          <div className="mt-8 mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
            <h2 id="question" className="text-base font-semibold">
              {WORDS.figure.question(c.title)}
            </h2>
            {c.presets.length > 1 && (
              <Button id="compare-open" variant="ghost" size="sm" className="-mr-2 text-primary max-[440px]:-ml-2.5" onClick={() => setComparing(true)}>
                {W.compare}
              </Button>
            )}
          </div>
          <Choices c={c} needs={health?.needs} />
          {error && (
            <p role="alert" className="mt-2 flex gap-1.5 text-[13px] text-warn">
              <CircleAlert className="mt-0.5 size-3.5 shrink-0" />
              {WORDS.home.couldntCheck}: {error}
            </p>
          )}
          <Skills s={s} c={c} health={health} />
          {c.listed.length > 0 && (
            <section aria-labelledby="listed-title" className="mt-10">
              <h2 id="listed-title" className="text-base font-semibold">
                {W.alsoKnow}
              </h2>
              <ul className="mt-2 flex flex-col gap-2">
                {c.listed.map((x) => (
                  <li key={x.url} className="text-[13.5px] text-muted-foreground">
                    <a href={x.url} target="_blank" rel="noreferrer" className="font-medium text-foreground underline-offset-3 hover:underline">
                      {x.title}
                    </a>
                    . {x.note}
                  </li>
                ))}
              </ul>
            </section>
          )}
          <CompareDialog c={c} needs={health?.needs} open={comparing} onOpenChange={setComparing} />
        </>
      )}
    </section>
  )
}
