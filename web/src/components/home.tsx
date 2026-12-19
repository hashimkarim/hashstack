// Home: what is loaded into every session (the ruler, by owner), what needs
// you (health's attention list, each item with at most one fix), the agents
// and a tile per category. Titles, fixes and labels are the CLI's; this only
// lays them out and sends a fix as the action it names.
import { useState } from "react"
import { Button } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"
import { Logo } from "@/components/logo"
import { useCategorySwitch } from "@/lib/category"
import { fmt, logoId, plural } from "@/lib/hashstack"
import { useHealth, usePanel } from "@/lib/panel"
import { cn } from "@/lib/utils"
import type { Attention, Category, Health, Layer, State } from "../../../src/contract.ts"
import { WORDS } from "../../../src/words.ts"

const W = WORDS.home
const CARD = "rounded-lg border border-border bg-card"
const LINK = "text-primary underline-offset-3 hover:underline"

// ---------------------------------------------------------------- the ruler

/** One part of the ruler: a layer of `status`, or the Claude plugins `health` adds (D5). */
type Segment = { key: string; label: string; note: string; tokens: number; href: string; colour: string }

const COLOUR: Record<Exclude<Layer["kind"], "category">, string> = { core: "bg-core", overlay: "bg-core/50", connector: "bg-connector", own: "bg-own" }
// Each category has its own colour, by its place in the manifest, so its tile and its part of the ruler match.
const HUES = ["bg-category", "bg-chart-1", "bg-chart-2", "bg-chart-3", "bg-chart-4", "bg-chart-5"]
const hue = (s: State, category?: string) => HUES[Math.max(0, s.stack.categories.findIndex((c) => c.id === category)) % HUES.length]

function segmentsOf(s: State, plugins: Health["plugins"] | undefined): Segment[] {
  const list = s.layers.map((l): Segment => ({
    key: `${l.kind}-${l.name ?? ""}`,
    label: l.label,
    note: l.kind === "core" ? W.coreNote : l.kind === "overlay" ? W.overlayNote : plural(l.skills ?? 0, W.skill),
    tokens: l.tokens,
    href: l.kind === "category" ? `#cat-${l.name}` : l.kind === "connector" ? "#connectors" : l.kind === "own" ? "#skills" : "#agents",
    colour: l.kind === "category" ? hue(s, l.name) : COLOUR[l.kind],
  }))
  const cost = plugins?.state === "ok" ? plugins.cost : []
  const tokens = cost.reduce((n, p) => n + p.tokens, 0)
  if (tokens) list.push({ key: "plugins", label: WORDS.page.plugins, note: plural(cost.reduce((n, p) => n + p.skills, 0), W.skill), tokens, href: "#plugins", colour: "bg-muted-foreground" })
  return list
}

/** The strip's width in flex-grow units: index.css makes a `grow-<n>` class for each, since the CSP and the page allow no inline size. */
const UNITS = 500
/** The scale ends at the first of these the figure leaves some room under. */
const SCALES = [1000, 2000, 4000, 6000, 8000, 10_000, 20_000, 40_000, 60_000, 80_000, 100_000]
const TICKS = ["left-0", "left-1/4 -translate-x-1/2", "left-1/2 -translate-x-1/2", "left-3/4 -translate-x-1/2", "right-0"]
const TICK_MARKS = ["left-0", "left-1/4", "left-1/2", "left-3/4", "right-0"]

function Ruler({ s, plugins }: { s: State; plugins: Health["plugins"] | undefined }) {
  const segments = segmentsOf(s, plugins)
  const total = segments.reduce((n, x) => n + x.tokens, 0)
  const scale = SCALES.find((x) => total <= x * 0.95) ?? total
  const { active } = s.rules.profiles
  // Rounded at each edge, not per segment, so the rounding never adds up along the strip.
  let sum = 0
  let edge = 0
  const widths = segments.map((x) => {
    sum += x.tokens
    const start = edge
    edge = Math.round((sum / scale) * UNITS)
    edge = Math.max(edge, start + 1)
    return edge - start
  })
  return (
    <section className="pt-1 pb-2">
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-1">
        <h1 id="page-title" className="text-[28px] leading-tight font-medium tracking-[-0.015em] max-[760px]:text-[22px]">
          {W.loaded}
        </h1>
        {active && (
          <p className="text-[13px] text-muted-foreground">
            {W.profile} {active}
          </p>
        )}
      </div>
      <div id="ruler" role="img" aria-label={`${W.loaded}: ${fmt(total)} ${W.tokens}`} className="relative mt-10">
        <div className="flex h-[34px] items-stretch">
          {segments.map((x, i) => (
            // The gap sits inside each segment, so the marker stays on the scale.
            <span key={x.key} title={`${x.label}: ${fmt(x.tokens)} ${W.tokens}`} className={cn("basis-0", `grow-${widths[i]}`)}>
              <span className={cn("mr-0.5 block h-full min-w-px rounded-[2px] max-[440px]:mr-px", x.colour)} />
            </span>
          ))}
          <span className="relative w-0 flex-none before:absolute before:-top-[30px] before:-bottom-2 before:left-0 before:border-l-2 before:border-foreground">
            <span className="absolute -top-[34px] right-1.5 text-[15px] font-semibold whitespace-nowrap tabular-nums max-[440px]:text-[13px]">
              <span id="total">{fmt(total)}</span> <small className="text-[13px] font-normal text-muted-foreground">{W.tokens}</small>
            </span>
          </span>
          <span className={cn("basis-0 bg-[repeating-linear-gradient(90deg,transparent_0_7px,var(--border)_7px_8px)]", `grow-${UNITS - edge}`)} />
        </div>
        <div className="relative mt-2 h-7 border-t border-border">
          {TICKS.map((at, i) => (
            <span key={at}>
              <i className={cn("absolute -top-px block h-1.5 border-l border-input", TICK_MARKS[i])} />
              <span className={cn("absolute top-2 text-[11.5px] leading-none text-muted-foreground tabular-nums", at)}>{fmt((scale / 4) * i)}</span>
            </span>
          ))}
        </div>
      </div>
      <ul id="ruler-legend" className="mt-1.5 grid grid-cols-4 gap-x-6 gap-y-0.5 max-[900px]:grid-cols-2 max-[440px]:grid-cols-1">
        {segments.map((x) => (
          <li key={x.key}>
            <a href={x.href} className="grid grid-cols-[10px_minmax(0,1fr)_auto] items-baseline gap-x-2 rounded-sm p-1.5 no-underline hover:bg-muted">
              <span aria-hidden="true" className={cn("size-2.5 self-center rounded-[2px]", x.colour)} />
              <span className="truncate">{x.label}</span>
              <span className="tabular-nums">{fmt(x.tokens)}</span>
              <span className="col-start-2 text-xs leading-[1.55] text-muted-foreground">{x.note}</span>
            </a>
          </li>
        ))}
      </ul>
      <details className="mt-2.5 text-[12.5px] text-muted-foreground">
        <summary className="w-max max-w-full cursor-pointer">{W.notCounted}</summary>
        {plugins?.state === "unavailable" && <p className="mt-1.5 max-w-[72ch]">{plugins.reason}</p>}
        <p className="mt-1.5 max-w-[72ch]">{W.notCountedText}</p>
      </details>
    </section>
  )
}

// ---------------------------------------------------------------- needs your attention

/** How many `act` items show before the rest fold. */
const SHOWN = 4

function AttentionItem({ item, disabled, onFix }: { item: Attention; disabled: boolean; onFix: () => void }) {
  const { fix } = item
  return (
    <li
      data-key={item.key}
      className="grid grid-cols-[14px_minmax(0,1fr)_auto] items-start gap-x-3 px-5 py-4 [&+&]:border-t [&+&]:border-border max-[760px]:px-4 max-[760px]:py-3.5"
    >
      <span aria-hidden="true" className={cn("mt-1.5 size-2.5 rotate-45 rounded-[2px]", item.severity === "act" ? "bg-warn" : "border-[1.5px] border-muted-foreground")} />
      <div className="min-w-0">
        <p className="font-semibold wrap-anywhere">{item.title}</p>
        <p className="mt-0.5 text-[13px] text-muted-foreground wrap-anywhere">{item.detail}</p>
      </div>
      {fix && (
        <div className="mt-0.5 min-[901px]:max-[1180px]:col-start-2 min-[901px]:max-[1180px]:mt-2 max-[760px]:col-start-2 max-[760px]:mt-2">
          {"docs" in fix ? (
            <Button asChild variant="outline" size="sm">
              <a href={fix.docs} target="_blank" rel="noreferrer">
                {fix.label}
              </a>
            </Button>
          ) : (
            <Button variant="outline" size="sm" disabled={disabled} onClick={onFix}>
              {fix.label}
            </Button>
          )}
        </div>
      )}
    </li>
  )
}

function NeedsAttention({ health, error, checking }: ReturnType<typeof useHealth>) {
  const { act, running } = usePanel()
  // The item whose steps are being read, and why the last ones couldn't be.
  const [asking, setAsking] = useState(false)
  const [refused, setRefused] = useState<string | null>(null)

  async function run(fix: Attention["fix"]) {
    if (!fix || "docs" in fix) return
    setAsking(true)
    setRefused(null)
    await act({ action: fix.action, ...fix.body }, { ok: fix.label, empty: W.nothing, failed: setRefused })
    setAsking(false)
  }
  const row = (item: Attention) => <AttentionItem key={item.key} item={item} disabled={asking || running || checking} onFix={() => run(item.fix)} />

  const items = health?.attention ?? []
  const first = items.filter((x) => x.severity === "act").slice(0, SHOWN)
  const rest = items.filter((x) => !first.includes(x))
  const quiet = error ? `${W.couldntCheck}: ${error}` : !health ? W.checking : first.length === 0 ? W.nothing : null
  return (
    <section id="attention" aria-labelledby="attention-title" aria-busy={checking}>
      <h2 id="attention-title" className="mb-2.5 text-base font-semibold">
        {W.attention}
      </h2>
      {quiet ? (
        <p id="attention-state" role="status" className={cn(CARD, "px-5 py-4 max-[760px]:px-4", error ? "text-destructive" : "text-muted-foreground")}>
          {quiet}
        </p>
      ) : (
        <ul id="attention-list" className={CARD}>
          {first.map(row)}
        </ul>
      )}
      {refused && (
        <p role="alert" className="mt-2 text-[13px] text-destructive wrap-anywhere">
          {refused}
        </p>
      )}
      {!error && rest.length > 0 && (
        <details id="attention-more" className="mt-2">
          <summary className={cn(LINK, "w-max cursor-pointer px-0.5 py-1.5 text-[13px]")}>
            {rest.length} {W.more}
          </summary>
          <ul className={cn(CARD, "mt-1.5")}>{rest.map(row)}</ul>
        </details>
      )}
    </section>
  )
}

// ---------------------------------------------------------------- agents and categories

function Agents({ s }: { s: State }) {
  const found = s.agents.filter((a) => a.found)
  return (
    <section id="home-agents" aria-labelledby="agents-title">
      <div className="mb-2.5 flex items-baseline justify-between gap-3">
        <h2 id="agents-title" className="text-base font-semibold">
          {W.agents}
        </h2>
        <a href="#agents" className={cn(LINK, "text-[13px]")}>
          {W.allAgents}
        </a>
      </div>
      {found.length === 0 ? (
        <p className={cn(CARD, "px-3.5 py-4 text-muted-foreground")}>{W.noAgents}</p>
      ) : (
        <ul className={CARD}>
          {found.map((a) => (
            <li key={a.name} className="grid grid-cols-[28px_minmax(0,1fr)] items-start gap-2.5 px-3.5 py-3 [&+&]:border-t [&+&]:border-border">
              <Logo id={logoId(a.name)} size="sm" />
              <div>
                <p className="font-semibold">{a.label}</p>
                <p
                  className={cn(
                    "mt-0.5 flex items-center gap-1.5 text-xs leading-[1.55] before:size-1.5 before:rounded-full before:bg-current",
                    !a.rulesOk ? "text-warn" : a.rules === "projectLevel" ? "text-muted-foreground" : "text-ok",
                  )}
                >
                  {a.rulesLabel}
                </p>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

/** A category: its page under the whole card, with its On/Off switch over it. */
function Tile({ s, c }: { s: State; c: Category }) {
  const { running } = usePanel()
  const { on, title, unsaved, turn } = useCategorySwitch(c)
  const tokens = s.layers.find((l) => l.kind === "category" && l.name === c.id)?.tokens
  return (
    <li className="relative">
      <a href={`#cat-${c.id}`} className={cn(CARD, "relative flex h-full flex-col gap-1 overflow-hidden py-3.5 pr-3.5 pl-5 no-underline hover:border-input")}>
        <span aria-hidden="true" className={cn("absolute inset-y-0 left-0 w-1", on && !c.comingSoon ? hue(s, c.id) : "bg-input")} />
        <span className="pr-11 font-semibold">{c.title}</span>
        <span className="text-[12.5px] leading-snug text-muted-foreground">{c.comingSoon ? W.comingLater : (title ?? c.description)}</span>
        {unsaved ? (
          <span className="mt-auto pt-2.5 text-[12.5px] font-medium text-primary">{WORDS.category.unsaved}</span>
        ) : (
          tokens !== undefined && (
            <span className="mt-auto pt-2.5 text-[12.5px] text-muted-foreground tabular-nums">
              {fmt(tokens)} {W.tokens}
            </span>
          )
        )}
      </a>
      {!c.comingSoon && <Switch className="absolute top-4 right-3.5" checked={on} disabled={running} aria-label={c.title} onCheckedChange={turn} />}
    </li>
  )
}

function Tiles({ s }: { s: State }) {
  return (
    <section aria-labelledby="tiles-title" className="mt-8">
      <h2 id="tiles-title" className="mb-3 text-[15px] font-semibold">
        {WORDS.rail.categories}
      </h2>
      <ul id="tiles" className="grid auto-rows-fr grid-cols-3 gap-2.5 max-[440px]:auto-rows-auto max-[760px]:grid-cols-2 max-[440px]:grid-cols-1">
        {s.stack.categories.map((c) => (
          <Tile key={c.id} s={s} c={c} />
        ))}
      </ul>
    </section>
  )
}

export function Home({ s }: { s: State }) {
  const check = useHealth()
  return (
    <section id="page-home" aria-labelledby="page-title" className="max-w-[980px]">
      <Ruler s={s} plugins={check.health?.plugins} />
      <div className="mt-9 grid grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)] items-start gap-6 max-[900px]:grid-cols-1">
        <NeedsAttention {...check} />
        <Agents s={s} />
      </div>
      <Tiles s={s} />
    </section>
  )
}
