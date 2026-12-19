// First-run setup: agents, rules, categories, connected apps, ready. It is the
// Setup page, which App opens by itself while the CLI says this machine isn't
// set up (`setup.done`) and the rail reopens. Installing an agent and setting
// up rules ask at once; categories and apps only collect unsaved changes,
// applied together by the last step. So leaving it half done leaves either
// nothing or a finished step, which the page reads back from status.
import { useEffect, useRef, useState, type ReactNode } from "react"
import { Check } from "lucide-react"
import { AgentsList, hasOwnRules, MoreAgents, OwnRules, RulesStatus, useAgents } from "@/components/agents"
import { Choices, Need } from "@/components/category"
import { useApplyChanges } from "@/components/drawer"
import { List, Page, Problem, Row } from "@/components/page"
import { OnOff } from "@/components/skill-row"
import { Button } from "@/components/ui/button"
import { choiceOf, choose } from "@/lib/category"
import { plural } from "@/lib/hashstack"
import { useHealth, usePanel, type Ask, type Body } from "@/lib/panel"
import { unsaved, useUnsaved } from "@/lib/unsaved"
import { cn } from "@/lib/utils"
import type { CatalogAgent, Category, Connector, Intent, NeedResult, State } from "../../../src/contract.ts"
import { WORDS } from "../../../src/words.ts"

const W = WORDS.setup

// ---------------------------------------------------------------- categories

const presetOf = (c: Category, to: Category["mode"]) => (typeof to === "string" ? undefined : c.presets.find((p) => p.id === to.preset))

/** What the category will be on, in words; null while it is off. */
function chosen(c: Category, intents: readonly Intent[]): string | null {
  const to = choiceOf(c, intents)
  return to === "off" ? null : (presetOf(c, to)?.title ?? WORDS.mode.ownMix)
}

/** A category's own question with one switch: on takes the choice in use, or else the recommended one. The other choices open under it. */
function CategoryRow({ c, needs, open, setOpen }: { c: Category; needs: NeedResult[] | undefined; open: boolean; setOpen: (open: boolean) => void }) {
  const intents = useUnsaved()
  const to = choiceOf(c, intents)
  const recommended = c.presets.find((p) => p.recommended) ?? c.presets[0]
  const preset = to === "off" ? recommended : presetOf(c, to)
  const on = to !== "off"
  const turn = (next: boolean) => {
    if (!next) setOpen(false)
    choose(c, !next ? "off" : c.mode !== "off" ? c.mode : { preset: recommended.id }, intents)
  }
  return (
    <Row
      data-category={c.id}
      name={<span id={`ask-${c.id}`}>{c.question}</span>}
      sub={
        <>
          {c.title}: {preset ? `${preset.about} ${plural(preset.picks.length, WORDS.home.skill)}.` : WORDS.mode.ownMix}
          {on && !open && preset && preset.requires.length > 0 && <div className="mt-1.5 flex flex-col gap-1">{preset.requires.map((r) => <Need key={r.label} of={r} needs={needs} />)}</div>}
        </>
      }
      action={<OnOff label={c.question} on={on} onSwitch={turn} />}
      below={
        on &&
        c.presets.length > 1 && (
          <div className="px-5 pb-3.5 max-[440px]:px-4">
            <Button variant="link" size="sm" className="h-auto p-0 text-[13px]" aria-expanded={open} onClick={() => setOpen(!open)}>
              {open ? W.hideChoices : W.otherChoices}
            </Button>
            {open && (
              <div className="mt-3">
                <Choices c={c} needs={needs} labelledBy={`ask-${c.id}`} pickOwn={false} />
              </div>
            )}
          </div>
        )
      }
    />
  )
}

// ---------------------------------------------------------------- connected apps

const appOn = (x: Connector, intents: readonly Intent[]) => intents.flatMap((i) => (i.kind === "connector" && i.id === x.name ? [i.on] : [])).at(-1) ?? x.on

function AppRow({ x, needs }: { x: Connector; needs: NeedResult[] | undefined }) {
  const intents = useUnsaved()
  const on = appOn(x, intents)
  const turn = (next: boolean) => {
    const rest = intents.filter((i) => !(i.kind === "connector" && i.id === x.name))
    unsaved.set(next === x.on ? rest : [...rest, { kind: "connector", id: x.name, on: next }])
  }
  return (
    <Row
      data-app={x.name}
      name={x.question}
      sub={
        <>
          {x.title}: {x.description}
          {on && x.source.kind === "manual" && (
            <p className="mt-1">
              {WORDS.step.manual}.{" "}
              <a href={x.source.url} target="_blank" rel="noreferrer" className="text-primary underline-offset-3 hover:underline">
                {WORDS.category.howTo}
              </a>
            </p>
          )}
          {on && x.source.requires.map((r) => <Need key={r.label} of={r} needs={needs} />)}
        </>
      }
      action={<OnOff label={x.question} on={on} onSwitch={turn} />}
    />
  )
}

// ---------------------------------------------------------------- the steps

/** The step this window is on, kept while you look at another page. */
let last = 0

export function SetupPage({ s }: { s: State }) {
  const { act, running } = usePanel()
  const { health } = useHealth()
  const intents = useUnsaved()
  const applyChanges = useApplyChanges()
  const agents = useAgents(s)
  const [step, setStep] = useState(last)
  const [openChoices, setOpenChoices] = useState<string | null>(null)
  const [refused, setRefused] = useState<string | null>(null)
  const title = useRef<HTMLButtonElement>(null)
  const shown = useRef(step)

  // A new step starts at its title, which also moves the keyboard there.
  useEffect(() => {
    if (shown.current === step) return
    shown.current = step
    title.current?.focus({ preventScroll: true })
    title.current?.scrollIntoView({ block: "nearest" })
  }, [step])

  const go = (to: number) => {
    setRefused(null)
    setStep((last = to))
  }
  const home = () => {
    last = 0
    location.hash = "home"
  }
  const run = (body: Body, ask: Ask) => {
    setRefused(null)
    return act(body, { ...ask, failed: setRefused })
  }
  const done: Body[] = s.setup.done ? [] : [{ action: "setup-done" }]
  const skipAll = async () => {
    if (done.length === 0 || (await run(done[0], { ok: W.skipAll, body: intents.length ? W.keeps : undefined })) === 0) home()
  }
  const finish = async () => {
    setRefused(null)
    if (intents.length) {
      if ((await applyChanges({ failed: setRefused }, done)) === 0) home()
    } else if (done.length === 0 || (await run(done[0], { ok: W.finish })) === 0) home()
  }

  const install = (a: CatalogAgent) => run({ action: "agent-install", name: a.id }, { ok: WORDS.agents.install })
  const files = s.rules.files.flatMap((f) => s.agents.filter((a) => a.name === f.agent).map((agent) => ({ ...f, agent })))
  const rulesDone = files.some((f) => f.agent.rules === "setUp") && files.every((f) => !f.agent.found || f.agent.rules === "setUp")
  const categories = s.stack.categories.filter((c) => !c.comingSoon)
  const on = {
    agents: [...agents.known, ...agents.others].map((a) => a.label),
    categories: categories.filter((c) => chosen(c, intents)),
    apps: s.connectors.filter((x) => appOn(x, intents)),
  }
  const names = (list: string[]) => list.join(", ") || W.none
  const next = <Button onClick={() => go(step + 1)}>{W.next}</Button>

  const steps: { title: string; say: string; now: string; done: boolean; body: ReactNode; primary: ReactNode; skip?: boolean }[] = [
    {
      title: W.agents,
      say: W.agentsSay,
      now: on.agents.join(", ") || WORDS.home.noAgents,
      done: on.agents.length > 0,
      body: (
        <>
          <AgentsList s={s} agents={agents} install={install} />
          <MoreAgents absent={agents.absent} install={install} />
        </>
      ),
      primary: next,
    },
    {
      title: W.rules,
      say: W.rulesSay,
      now: rulesDone ? WORDS.rules.setUp : WORDS.rules.notSetUp,
      done: rulesDone,
      body: (
        <List id="setup-rules">
          {files.map((f) => (
            <Row
              key={f.path}
              data-agent={f.agent.name}
              name={f.agent.label}
              sub={
                <span className="flex flex-wrap items-baseline gap-x-3">
                  {f.agent.found ? <RulesStatus state={f.agent.rules} label={f.agent.rulesLabel!} /> : <span>{W.notInstalled}</span>}
                  <code>{f.path}</code>
                  {f.agent.name === "gemini" && <span>{W.shared}</span>}
                </span>
              }
            />
          ))}
          {hasOwnRules(s) && <OwnRules makeProfiles={() => run({ action: "rules-profiles" }, { ok: WORDS.agents.makeProfiles })} />}
        </List>
      ),
      primary: rulesDone ? (
        next
      ) : (
        <Button id="rules-setup" disabled={running} onClick={() => run({ action: "rules-setup" }, { ok: WORDS.agents.setUp, empty: WORDS.agents.current })}>
          {WORDS.agents.setUp}
        </Button>
      ),
      skip: !rulesDone,
    },
    {
      title: W.categories,
      say: W.categoriesSay,
      now: names(on.categories.map((c) => c.title)),
      done: on.categories.length > 0,
      body: (
        <List>
          {categories.map((c) => (
            <CategoryRow key={c.id} c={c} needs={health?.needs} open={openChoices === c.id} setOpen={(open) => setOpenChoices(open ? c.id : null)} />
          ))}
        </List>
      ),
      primary: next,
    },
    {
      title: W.apps,
      say: W.appsSay,
      now: names(on.apps.map((x) => x.title)),
      done: on.apps.length > 0,
      body: (
        <List>
          {s.connectors.map((x) => (
            <AppRow key={x.name} x={x} needs={health?.needs} />
          ))}
        </List>
      ),
      primary: next,
    },
    {
      title: W.ready,
      say: intents.length ? W.readySay : W.doneSay,
      now: "",
      done: false,
      body: (
        <List id="setup-summary">
          <Row
            name={W.agents}
            sub={
              <>
                {on.agents.join(", ") || WORDS.home.noAgents}
                {agents.catalog
                  ?.filter((a) => a.installed && a.signedIn === false)
                  .map((a) => (
                    <span key={a.id} className="block">
                      {a.label}: {WORDS.agents.signedOut} <code>{a.signIn}</code> {WORDS.agents.toSignIn}
                    </span>
                  ))}
              </>
            }
          />
          <Row name={W.rules} sub={<RulesStatus state={rulesDone ? "setUp" : "notSetUp"} label={rulesDone ? WORDS.rules.setUp : WORDS.rules.notSetUp} />} />
          <Row
            name={W.categories}
            sub={
              on.categories.length
                ? on.categories.map((c) => (
                    <div key={c.id}>
                      {c.title}: {chosen(c, intents)}
                      {/* What still has to be there for it to work; a need you have isn't news. */}
                      {presetOf(c, choiceOf(c, intents))
                        ?.requires.filter((r) => health?.needs.find((n) => n.label === r.label)?.state !== "met")
                        .map((r) => <Need key={r.label} of={r} needs={health?.needs} />)}
                    </div>
                  ))
                : W.none
            }
          />
          <Row name={W.apps} sub={names(on.apps.map((x) => (x.source.kind === "manual" ? `${x.title} (${WORDS.step.manual})` : x.title)))} />
        </List>
      ),
      primary: (
        <Button id="setup-finish" disabled={running} onClick={finish}>
          {intents.length ? WORDS.ui.applyChanges : W.finish}
        </Button>
      ),
    },
  ]

  return (
    <Page
      route="setup"
      title={WORDS.page.setup}
      lede={W.lede}
      action={
        <Button id="setup-skip" variant="ghost" className="text-muted-foreground max-[760px]:-ml-2.5" disabled={running} onClick={skipAll}>
          {W.skipAll}
        </Button>
      }
    >
      {/* The route is also this list's id: the margin keeps the browser from scrolling to it, past the page's title. */}
      <ol id="setup" className="scroll-mt-[100svh] rounded-lg border border-border">
        {steps.map((x, i) => {
          const current = i === step
          return (
            <li key={x.title} aria-current={current ? "step" : undefined} className="grid grid-cols-[28px_minmax(0,1fr)] gap-x-3.5 px-5 py-4 max-[760px]:px-4 max-[440px]:gap-x-3 [&+&]:border-t [&+&]:border-border">
              <span
                aria-hidden="true"
                className={cn(
                  "grid size-7 place-items-center rounded-full border text-[13px] tabular-nums",
                  current ? "border-primary bg-primary font-semibold text-primary-foreground" : x.done ? "border-ok text-ok" : "border-input text-muted-foreground",
                )}
              >
                {x.done && !current ? <Check className="size-3.5" /> : i + 1}
              </span>
              <h2 id={current ? "setup-title" : undefined} className="min-w-0 text-base font-semibold">
                <button ref={current ? title : undefined} type="button" aria-expanded={current} onClick={() => go(i)} className="w-full scroll-mt-28 cursor-pointer rounded-sm text-left leading-7">
                  {x.title}
                </button>
              </h2>
              {!current && x.now && <p className="col-start-2 text-[13px] text-muted-foreground wrap-anywhere">{x.now}</p>}
              {current && (
                <div className="col-start-2 max-[760px]:col-span-2 max-[760px]:col-start-1">
                  <p className="mt-0.5 mb-4 max-w-[66ch] text-muted-foreground max-[760px]:mt-2">{x.say}</p>
                  {x.body}
                  {refused && <Problem text={refused} />}
                  <div id="setup-actions" className="mt-5 mb-1 flex flex-wrap items-center gap-2">
                    {x.primary}
                    {x.skip && (
                      <Button id="setup-skip-step" variant="ghost" onClick={() => go(step + 1)}>
                        {W.skip}
                      </Button>
                    )}
                    {step > 0 && (
                      <Button id="setup-back" variant="ghost" className="text-muted-foreground" onClick={() => go(step - 1)}>
                        {W.back}
                      </Button>
                    )}
                  </div>
                </div>
              )}
            </li>
          )
        })}
      </ol>
    </Page>
  )
}
