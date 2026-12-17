// First-run setup: a guided pass over the same actions as the panel (agents,
// rules, categories). It opens by itself only while the CLI says this machine
// isn't set up yet; Setup in the top bar reopens it.
import { useCallback, useEffect, useState, type ReactNode } from "react"
import { Check, ChevronDown, ExternalLink, Minus, RefreshCw, X } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { Skeleton } from "@/components/ui/skeleton"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { Logo } from "@/components/logo"
import { Mark } from "@/components/sidebar"
import { CopyButton, Group } from "@/components/panels"
import { api, logoId, plural } from "@/lib/hashstack"
import { WORDS } from "../../../src/words.ts"
import type { CatalogAgent, State } from "../../../src/contract.ts"
import { usePanel } from "@/lib/panel"
import { cn } from "@/lib/utils"

const STEPS = ["Agents", "Rules", "Categories", "Ready"]
type Step = { title: string; intro: string; body: ReactNode; left: ReactNode; right: ReactNode }
type Agents = CatalogAgent[] | { error: string } | null // null while checking

function Status({ tone, children }: { tone: "ok" | "warn" | "off"; children: ReactNode }) {
  return (
    <Badge
      variant="outline"
      className={cn(
        "gap-1.5 font-normal",
        tone === "ok" && "text-foreground",
        tone === "warn" && "border-warn/40 text-warn",
        tone === "off" && "text-muted-foreground",
      )}
    >
      <span className={cn("size-1.5 rounded-full", tone === "ok" ? "bg-ok" : tone === "warn" ? "bg-warn" : "bg-muted-foreground/50")} />
      {children}
    </Badge>
  )
}

function statusOf(a: CatalogAgent): ["ok" | "warn" | "off", string] {
  if (!a.installed) return ["off", "Not installed"]
  if (a.signedIn === true) return ["ok", "Signed in"]
  if (a.signedIn === false) return ["warn", "Not signed in"]
  return ["ok", "Installed"]
}

function AgentRow({ a, onInstall }: { a: CatalogAgent; onInstall: (a: CatalogAgent) => void }) {
  const [tone, text] = statusOf(a)
  const signIn = a.installed && a.signIn && a.signedIn !== true
  return (
    <li className="flex flex-wrap items-center gap-3 px-4 py-3">
      <Logo id={a.id} />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium">{a.label}</p>
        <p className="truncate text-xs text-muted-foreground">{a.blurb}</p>
      </div>
      <Status tone={tone}>{text}</Status>
      {a.installed ? (
        <Button asChild variant="ghost" size="icon-sm" aria-label={`${a.label} docs`} title="Docs">
          <a href={a.docs} target="_blank" rel="noreferrer">
            <ExternalLink />
          </a>
        </Button>
      ) : a.install ? (
        <Button size="sm" variant="outline" onClick={() => onInstall(a)}>
          Install
        </Button>
      ) : (
        <Button asChild size="sm" variant="ghost">
          <a href={a.docs} target="_blank" rel="noreferrer">
            Guide <ExternalLink />
          </a>
        </Button>
      )}
      {signIn && (
        <div className="flex w-full items-center gap-2 pl-12 text-xs text-muted-foreground">
          <span>{a.signedIn === false ? "Sign in from a terminal" : "Not signed in yet? Run in a terminal"}</span>
          <span className="flex items-center gap-1 rounded-md border border-border bg-muted pl-2">
            <code className="font-mono text-foreground">{a.signIn}</code>
            <CopyButton text={a.signIn!} />
          </span>
        </div>
      )}
    </li>
  )
}

function MoreAgents({ more }: { more: CatalogAgent[] }) {
  const installed = more.filter((a) => a.installed).length
  return (
    <Collapsible className="group/more rounded-xl border border-border">
      <CollapsibleTrigger className="flex w-full items-center gap-3 px-4 py-3 text-left text-sm hover:bg-accent/50">
        <span className="flex -space-x-1.5">
          {more.slice(0, 3).map((a) => (
            <Logo key={a.id} id={a.id} size="xs" />
          ))}
        </span>
        <span className="flex-1 font-medium">
          More agents <span className="font-normal text-muted-foreground">{installed ? `${installed} installed` : more.length}</span>
        </span>
        <ChevronDown className="size-4 text-muted-foreground transition-transform group-data-[state=open]/more:rotate-180" />
      </CollapsibleTrigger>
      <CollapsibleContent className="border-t border-border px-4 py-3">
        <ul className="grid grid-cols-2 gap-1 sm:grid-cols-3">
          {more.map((a) => (
            <li key={a.id}>
              <a
                href={a.docs}
                target="_blank"
                rel="noreferrer"
                title={`${a.label}: ${a.installed ? "installed" : "install guide"}`}
                className="flex items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-accent"
              >
                <Logo id={a.id} size="sm" />
                <span className="min-w-0 flex-1 truncate">{a.label}</span>
                {a.installed ? <Check className="size-3.5 text-ok" aria-label="Installed" /> : <ExternalLink className="size-3.5 text-muted-foreground" aria-label="Guide" />}
              </a>
            </li>
          ))}
        </ul>
        <p className="mt-3 text-xs text-muted-foreground">
          These install from their own guides. hashstack sets up rules for Claude Code, Codex, Gemini and Antigravity so far.
        </p>
      </CollapsibleContent>
    </Collapsible>
  )
}

function CheckLine({ state, children }: { state: boolean | null; children: ReactNode }) {
  const Icon = state === true ? Check : state === false ? X : Minus
  return (
    <li className={cn("flex items-center gap-1.5 text-xs", state === true ? "text-foreground" : state === false ? "text-warn" : "text-muted-foreground")}>
      <Icon className={cn("size-3.5", state === true && "text-ok")} />
      {children}
    </li>
  )
}

export function Setup({ s, onClose }: { s: State; onClose: () => void }) {
  const { act } = usePanel()
  const [step, setStep] = useState(0)
  const [agents, setAgents] = useState<Agents>(null)
  const [rulesMode, setRulesMode] = useState<"merge" | "profiles">("merge")
  const [picked, setPicked] = useState<Set<string>>(new Set())

  const loadAgents = useCallback(async () => {
    setAgents(null)
    try {
      setAgents((await (await api("/api/agents")).json()) as CatalogAgent[])
    } catch (err) {
      setAgents({ error: (err as Error).message })
    }
  }, [])
  useEffect(() => {
    loadAgents()
  }, [loadAgents])

  const go = (n: number) => {
    setStep(n)
    if (n === 3) loadAgents() // sign-in and rules may have changed since the first check
    document.getElementById("setup")?.scrollTo(0, 0)
  }

  async function install(a: CatalogAgent) {
    const host = new URL(a.install!.match(/https:\/\/\S+/)![0]).host
    const exit = await act({ action: "agent-install", name: a.id }, {
      title: `Install ${a.label}?`,
      body: (
        <>
          <p>Runs {a.label}'s official installer from {host}:</p>
          <pre className="overflow-x-auto rounded-md border border-border bg-muted px-3 py-2 text-xs text-foreground">{a.install}</pre>
          <p>
            It installs into your home folder and may add that folder to your shell profile or user PATH. The script is run as its vendor publishes it;
            hashstack doesn't pin it.
          </p>
        </>
      ),
      ok: "Install",
    })
    if (exit != null) await loadAgents()
  }

  const ghost = (label: ReactNode, onClick: () => void) => (
    <Button variant="ghost" onClick={onClick}>
      {label}
    </Button>
  )
  const primary = (label: ReactNode, onClick: () => void) => <Button onClick={onClick}>{label}</Button>

  function agentsStep(): Step {
    const head = {
      title: "Connect your coding agents",
      intro: "hashstack sets up the agents you already use. Connect one or more, or continue without one and come back from Setup later.",
    }
    if (!agents)
      return {
        ...head,
        body: (
          <Group className="skeleton" id="setup-agents-loading">
            {[0, 1, 2].map((i) => (
              <li key={i} className="flex items-center gap-3 px-4 py-3">
                <Skeleton className="size-9 rounded-lg" />
                <div className="flex flex-1 flex-col gap-1.5">
                  <Skeleton className="h-3 w-1/3" />
                  <Skeleton className="h-3 w-1/2" />
                </div>
              </li>
            ))}
          </Group>
        ),
        left: null,
        right: null,
      }
    if ("error" in agents)
      return {
        ...head,
        body: <p className="text-sm text-destructive">Couldn't check your agents: {agents.error}</p>,
        left: null,
        right: primary("Check again", loadAgents),
      }
    const any = agents.some((a) => a.installed)
    return {
      ...head,
      body: (
        <>
          <Group id="setup-agents">
            {agents
              .filter((a) => a.featured)
              .map((a) => (
                <AgentRow key={a.id} a={a} onInstall={install} />
              ))}
          </Group>
          <MoreAgents more={agents.filter((a) => !a.featured)} />
        </>
      ),
      left: ghost(
        <>
          <RefreshCw /> Check again
        </>,
        loadAgents,
      ),
      right: primary(any ? "Continue" : "Continue without an agent", () => go(1)),
    }
  }

  function rulesStep(): Step {
    // All three rule files, installed agent or not: a file written now is read
    // by its agent from the first run after it's installed.
    const { files, profiles } = s.rules
    const rows = files.map((f) => {
      const a = s.agents.find((x) => x.name === f.agent)
      return { ...f, label: a?.label ?? f.agent, found: Boolean(a?.found), setUp: a?.rules === "setUp" }
    })
    const allSetUp = rows.every((r) => r.setUp)
    const own = rows.filter((r) => r.own && !r.setUp)
    const choose = own.length > 0 && !profiles.active
    const setUp =
      choose && rulesMode === "profiles"
        ? primary("Back up and make profiles", () => act({ action: "rules-profiles" }, { ok: "Make profiles" }))
        : primary(choose ? "Back up and merge" : "Back up and set up", () => act({ action: "rules-setup" }, { ok: choose ? "Merge" : "Set up" }))
    return {
      title: "Set up hashstack's rules",
      intro: "hashstack's rules load into every session. Agents you haven't installed yet get their file now, so they start with the rules.",
      body: (
        <>
          <Group>
            {rows.map((r) => (
              <li key={r.agent} className="flex items-center gap-3 px-4 py-3">
                <Logo id={logoId(r.agent)} />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium">{r.label}</p>
                  <code className="block truncate font-mono text-xs text-muted-foreground">{r.path}</code>
                </div>
                {r.setUp ? (
                  <Status tone="ok">{WORDS.rules.setUp}</Status>
                ) : r.own ? (
                  <Status tone="warn">Has your rules</Status>
                ) : r.found ? (
                  <Status tone="warn">{WORDS.rules.notSetUp}</Status>
                ) : (
                  <Status tone="off">Not installed yet</Status>
                )}
              </li>
            ))}
          </Group>
          {choose && (
            <>
              <p className="text-sm">
                You already have your own rules in {own.map((r) => r.path).join(", ")}. How should hashstack's sit with them?
              </p>
              <RadioGroup value={rulesMode} onValueChange={(v) => setRulesMode(v as "merge" | "profiles")} className="grid gap-2 sm:grid-cols-2">
                {(
                  [
                    ["merge", "Merge", "hashstack's rules go at the top of each file; your rules stay below it."],
                    ["profiles", "Separate profiles", "Your files become the profile my-setup; hashstack's rules get their own. Switch between them any time from the panel."],
                  ] as const
                ).map(([mode, title, text]) => (
                  <label
                    key={mode}
                    className="flex cursor-pointer gap-3 rounded-xl border border-border p-4 hover:bg-accent/50 has-data-[state=checked]:border-primary has-data-[state=checked]:bg-primary/5"
                  >
                    <RadioGroupItem value={mode} className="mt-0.5" />
                    <span className="flex flex-col gap-1">
                      <span className="text-sm font-medium">{title}</span>
                      <span className="text-xs text-muted-foreground">{text}</span>
                    </span>
                  </label>
                ))}
              </RadioGroup>
            </>
          )}
          {!choose && profiles.active && <p className="text-sm">Profile {profiles.active} is active, so its files are the ones set up.</p>}
          <p className="text-xs text-muted-foreground">Your agents' rule and settings files are backed up first, never sign-in tokens or history.</p>
        </>
      ),
      left: ghost("Back", () => go(0)),
      right: allSetUp ? (
        primary("Continue", () => go(2))
      ) : (
        <>
          {ghost("Skip", () => go(2))}
          {setUp}
        </>
      ),
    }
  }

  function categoriesStep(): Step {
    // Per category: its recommended preset, or Off. Other presets and single skills are in the Stack tab.
    const list = s.stack.categories.flatMap((c) => {
      const preset = c.presets.find((p) => p.recommended) ?? c.presets[0]
      return c.comingSoon || !preset ? [] : [{ c, preset }]
    })
    const todo = list.filter(({ c }) => c.mode === "off" && picked.has(c.id))
    const toggle = (id: string, on: boolean) =>
      setPicked((p) => {
        const n = new Set(p)
        if (on) n.add(id)
        else n.delete(id)
        return n
      })
    return {
      title: "Turn on categories for your work",
      intro:
        "Each category installs a recommended choice of skills. Their descriptions load into every session, so turn on only what you do. Other choices and single skills are in the Stack tab, any time.",
      body: (
        <ul id="setup-categories" className="grid gap-2 sm:grid-cols-2">
          {list.map(({ c, preset }) => {
            const on = c.mode !== "off"
            const sel = on || picked.has(c.id)
            const meta = [preset.picks.length ? plural(preset.picks.length, "skill") : null, preset.manual.length ? "a step by hand" : null].filter(Boolean).join(" and ")
            return (
              <li key={c.id}>
                <label
                  className={cn(
                    "flex h-full cursor-pointer gap-3 rounded-xl border border-border p-4 hover:bg-accent/50",
                    sel && "border-primary bg-primary/5",
                    on && "cursor-default",
                  )}
                >
                  <Checkbox checked={sel} disabled={on} onCheckedChange={(v) => toggle(c.id, v === true)} className="mt-0.5" aria-label={`Turn on ${c.title}`} />
                  <span className="flex flex-col gap-1">
                    <span className="flex items-center gap-2 text-sm font-medium">
                      {c.title}
                      {on && <Status tone="ok">On</Status>}
                    </span>
                    <span className="text-xs text-muted-foreground">{c.question}</span>
                    <span className="text-xs text-muted-foreground/80">
                      {preset.title}
                      {meta && `: ${meta}`}
                    </span>
                  </span>
                </label>
              </li>
            )
          })}
        </ul>
      ),
      left: ghost("Back", () => go(1)),
      right: todo.length ? (
        <>
          {ghost("Skip", () => go(3))}
          {primary(`Turn on ${todo.length} ${todo.length === 1 ? "category" : "categories"}`, async () => {
            const bodies = todo.map(({ c, preset }) => ({ action: "stack-set", category: c.id, preset: preset.id }))
            const title = `Turn on ${todo.length === 1 ? todo[0].c.title : `${todo.length} categories`}?`
            if ((await act(bodies, { title, empty: "Nothing to install or disable; only your choices are saved.", ok: "Turn on" })) === 0) for (const { c } of todo) toggle(c.id, false)
          })}
        </>
      ) : (
        primary("Continue", () => go(3))
      ),
    }
  }

  function readyStep(): Step {
    const title = "You're set"
    const back = ghost("Back", () => go(2))
    if (!agents || "error" in agents)
      return { title, intro: agents ? `Couldn't check your agents: ${agents.error}` : "Checking your setup…", body: null, left: back, right: null }
    const installed = agents.filter((a) => a.installed)
    const on = s.stack.categories.filter((c) => c.mode !== "off")
    return {
      title,
      intro: "Here's what's in place. Anything unchecked can be finished later from the panel.",
      body: (
        <>
          {installed.length ? (
            <Group>
              {installed.map((a) => (
                <li key={a.id} className="flex items-start gap-3 px-4 py-3">
                  <Logo id={a.id} />
                  <div className="flex flex-col gap-1.5">
                    <p className="text-sm font-medium">{a.label}</p>
                    <ul className="flex flex-wrap gap-x-4 gap-y-1">
                      <CheckLine state={true}>Installed</CheckLine>
                      {a.signedIn === null ? (
                        <CheckLine state={null}>{a.signIn ? `Sign-in unknown, run ${a.signIn}` : "Sign-in unknown"}</CheckLine>
                      ) : (
                        <CheckLine state={a.signedIn}>{a.signedIn ? "Signed in" : `Run ${a.signIn} to sign in`}</CheckLine>
                      )}
                      {a.rules ? (
                        <CheckLine state={a.rules === "setUp"}>{WORDS.rules[a.rules]}</CheckLine>
                      ) : (
                        <CheckLine state={null}>Rules not managed</CheckLine>
                      )}
                    </ul>
                  </div>
                </li>
              ))}
            </Group>
          ) : (
            <div className="rounded-xl border border-dashed border-border px-5 py-6 text-sm">
              <p>No agent connected yet.</p>
              <p className="text-muted-foreground">After you install one, open Setup in the top bar to set it up.</p>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border px-4 py-3 text-sm">
            <span className="text-muted-foreground">Categories</span>
            {on.length ? on.map((c) => <Badge key={c.id} variant="secondary">{c.title}</Badge>) : <span className="text-muted-foreground">None yet</span>}
          </div>
        </>
      ),
      left: back,
      right: primary("Finish", onClose),
    }
  }

  const cur = [agentsStep, rulesStep, categoriesStep, readyStep][step]()
  return (
    <section id="setup" aria-labelledby="setup-title" className="fixed inset-0 z-30 overflow-y-auto bg-background">
      <div className="mx-auto flex min-h-full max-w-2xl flex-col gap-6 px-5 py-8 sm:py-12">
        <div className="flex items-center gap-2.5">
          <Mark />
          <span className="flex-1 font-semibold tracking-tight">hashstack</span>
          <Button id="setup-skip" variant="ghost" size="sm" onClick={onClose}>
            Skip setup
          </Button>
        </div>
        <ol id="setup-steps" aria-label="Setup steps" className="grid grid-cols-4 gap-2">
          {STEPS.map((t, i) => (
            <li key={t} aria-current={i === step ? "step" : undefined} className="flex flex-col gap-1.5">
              <span className={cn("h-1 rounded-full", i <= step ? "bg-primary" : "bg-muted")} />
              <span className={cn("text-xs", i === step ? "font-medium text-foreground" : "text-muted-foreground")}>{t}</span>
            </li>
          ))}
        </ol>
        <div className="flex flex-col gap-1.5">
          <p id="setup-kicker" className="text-xs text-muted-foreground">
            Step {step + 1} of {STEPS.length}
          </p>
          <h2 id="setup-title" className="text-2xl font-semibold tracking-tight">
            {cur.title}
          </h2>
          <p id="setup-intro" className="max-w-[60ch] text-sm text-muted-foreground">
            {cur.intro}
          </p>
        </div>
        <div id="setup-body" className="flex flex-col gap-4">
          {cur.body}
        </div>
        <div id="setup-actions" className="mt-auto flex items-center justify-between gap-2 border-t border-border pt-5">
          <div className="flex gap-2">{cur.left}</div>
          <div className="flex gap-2">{cur.right}</div>
        </div>
      </div>
    </section>
  )
}
