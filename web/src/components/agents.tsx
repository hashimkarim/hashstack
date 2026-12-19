// Agents and rules: every agent on this computer with one status, the rules
// they load (read-only), and the agents that can be installed. The labels and
// states are the CLI's (`status`, `agents --json`, `rules show --json`); each
// button previews its action first.
import { useState, type ReactNode } from "react"
import { Button } from "@/components/ui/button"
import { Logo } from "@/components/logo"
import { Block, List, Page, Problem, Row } from "@/components/page"
import { logoId } from "@/lib/hashstack"
import { usePanel, useRead, type Ask, type Body } from "@/lib/panel"
import { cn } from "@/lib/utils"
import type { CatalogAgent, RulesState, RulesText, State } from "../../../src/contract.ts"
import { WORDS } from "../../../src/words.ts"

const W = WORDS.agents

/** Where an agent's rules stand, as a dot and the CLI's label; without a state, just the words. */
export const RulesStatus = ({ state, label }: { state?: RulesState | null; label: string }) => (
  <span
    data-status
    className={cn(
      "flex items-baseline gap-1.5 before:size-1.5 before:self-center before:rounded-full before:bg-current",
      state === "setUp" ? "text-ok" : state === "notSetUp" || state === "missing" ? "text-warn" : undefined,
    )}
  >
    {label}
  </span>
)

/** An agent on this computer. `rules` and `signIn` come from different commands, so either may be missing. */
function AgentRow({ s, name, label, rules, agent, install }: { s: State; name: string; label: string; rules: State["agents"][number] | undefined; agent: CatalogAgent | undefined; install: (a: CatalogAgent) => void }) {
  const { running } = usePanel()
  const path = s.rules.files.find((f) => f.agent === name)?.path
  return (
    <Row
      data-agent={name}
      lead={<Logo id={logoId(name)} size="sm" />}
      name={label}
      sub={
        <span className="flex flex-wrap items-baseline gap-x-3">
          <RulesStatus state={rules?.rules} label={rules?.rulesLabel ?? (agent?.rules ? WORDS.rules[agent.rules] : W.noRulesFile)} />
          {path && <code>{path}</code>}
          {agent && !agent.installed && <span>{W.notOnPath}</span>}
          {agent?.signedIn === true && <span>{W.signedIn}</span>}
          {agent?.signedIn === false && (
            <span>
              {W.signedOut} <code>{agent.signIn}</code> {W.toSignIn}
            </span>
          )}
        </span>
      }
      action={
        agent?.install && !agent.installed ? (
          <Button variant="outline" size="sm" disabled={running} onClick={() => install(agent)}>
            {W.install}
          </Button>
        ) : undefined
      }
    />
  )
}

/** One set of rules: its size, and its text as plain text when asked for. The panel never writes it. */
function Rules({ s, which }: { s: State; which: "core" | "personal" }) {
  const [open, setOpen] = useState(false)
  const { data, error } = useRead<RulesText>(`/api/rules?which=${which}`)
  const layer = s.layers.find((l) => l.kind === (which === "core" ? "core" : "overlay"))
  const note = which === "core" ? W.everyAgent : W.afterThem
  return (
    <Row
      data-rules={which}
      name={WORDS.layer[which === "core" ? "core" : "overlay"]}
      sub={data && !data.exists ? (which === "core" ? W.noCore : W.noPersonal) : layer ? `${WORDS.figure.tokens(layer.tokens, true)}, ${note}` : note}
      action={
        data?.exists && (
          <Button variant="outline" size="sm" aria-expanded={open} aria-controls={`rules-${which}`} onClick={() => setOpen(!open)}>
            {open ? W.hide : W.read}
          </Button>
        )
      }
      below={
        <>
          {error && <div className="px-5 max-[440px]:px-4"><Problem text={error} /></div>}
          {data && (open || !data.exists) && (
            <p className="px-5 pb-3 text-[13px] text-muted-foreground max-[440px]:px-4">
              {W.file} <code className="font-mono text-[12.5px] text-foreground wrap-anywhere select-all">{data.path}</code>
            </p>
          )}
          {data?.exists && open && (
            // Plain text only: rules are never rendered as HTML or markdown.
            <pre id={`rules-${which}`} tabIndex={0} className="max-h-[60svh] overflow-y-auto rounded-b-lg border-t border-border bg-background px-5 py-4 font-mono text-[12.5px] leading-[1.6] whitespace-pre-wrap wrap-anywhere max-[440px]:px-4">
              {data.text}
            </pre>
          )}
        </>
      }
    />
  )
}

/** The agents on this computer and the rest of the catalog, once `agents --json` answers. `known` are the ones hashstack has rules for, `others` the rest. */
export function useAgents(s: State) {
  const { data: catalog, error } = useRead<CatalogAgent[]>("/api/agents")
  const known = s.agents.filter((a) => a.found)
  return {
    catalog,
    error,
    known,
    others: (catalog ?? []).filter((a) => a.installed && !s.agents.some((x) => x.name === a.id)),
    absent: (catalog ?? []).filter((a) => !a.installed && !known.some((x) => x.name === a.id)),
  }
}

type Install = (a: CatalogAgent) => void

export function AgentsList({ s, agents: { catalog, error, known, others }, install }: { s: State; agents: ReturnType<typeof useAgents>; install: Install }) {
  return (
    <>
      <List id="agents-list">
        {known.map((a) => (
          <AgentRow key={a.name} s={s} name={a.name} label={a.label} rules={a} agent={catalog?.find((x) => x.id === a.name)} install={install} />
        ))}
        {others.map((a) => (
          <AgentRow key={a.id} s={s} name={a.id} label={a.label} rules={undefined} agent={a} install={install} />
        ))}
        {known.length + others.length === 0 && <Row name={WORDS.home.noAgents} />}
      </List>
      {error && <Problem text={`${WORDS.home.couldntCheck}: ${error}`} />}
    </>
  )
}

/** The agents that aren't here: the ones with an installer (and `more` rows), then the rest, folded, with their install guide. */
export function MoreAgents({ absent, install, more }: { absent: CatalogAgent[]; install: Install; more?: ReactNode }) {
  const { running } = usePanel()
  const installable = absent.filter((a) => a.install)
  const guided = absent.filter((a) => !a.install)
  if (absent.length === 0) return null
  return (
    <Block id="more-agents" title={W.more}>
      {(installable.length > 0 || more) && (
        <List>
          {installable.map((a) => (
            <Row
              key={a.id}
              data-agent={a.id}
              lead={<Logo id={logoId(a.id)} size="sm" />}
              name={a.label}
              sub={a.blurb}
              action={
                <Button variant="outline" size="sm" disabled={running} onClick={() => install(a)}>
                  {W.install}
                </Button>
              }
            />
          ))}
          {more}
        </List>
      )}
      {guided.length > 0 && (
        <details className="mt-2">
          <summary className="w-max cursor-pointer px-0.5 py-1.5 text-[13px] text-primary underline-offset-3 hover:underline">
            {guided.length} {WORDS.home.more}
          </summary>
          <div className="mt-1.5">
            <List>
              {guided.map((a) => (
                <Row
                  key={a.id}
                  data-agent={a.id}
                  lead={<Logo id={logoId(a.id)} size="sm" />}
                  name={a.label}
                  sub={a.blurb}
                  action={
                    <Button asChild variant="ghost" size="sm">
                      <a href={a.docs} target="_blank" rel="noreferrer">
                        {W.guide}
                      </a>
                    </Button>
                  }
                />
              ))}
            </List>
          </div>
        </details>
      )}
    </Block>
  )
}

/** Your own rules in a file hashstack's aren't in yet, and no profile holding them: the one time splitting them into profiles helps. */
export const hasOwnRules = (s: State) => !s.rules.profiles.active && s.rules.files.some((f) => f.own && s.agents.find((a) => a.name === f.agent)?.rules !== "setUp")

export function OwnRules({ makeProfiles }: { makeProfiles: () => void }) {
  const { running } = usePanel()
  return (
    <Row
      name={W.ownRules}
      sub={W.ownRulesNote}
      action={
        <Button id="rules-profiles" variant="outline" size="sm" disabled={running} onClick={makeProfiles}>
          {W.makeProfiles}
        </Button>
      }
    />
  )
}

export function AgentsPage({ s }: { s: State }) {
  const { act, running } = usePanel()
  const agents = useAgents(s)
  const [refused, setRefused] = useState<string | null>(null)
  const run = (body: Body, ask: Ask) => {
    setRefused(null)
    return act(body, { ...ask, failed: setRefused })
  }
  const install = (a: CatalogAgent) => run({ action: "agent-install", name: a.id }, { ok: W.install })

  const files = s.rules.files.map((f) => ({ ...f, agent: s.agents.find((a) => a.name === f.agent) }))
  /** The agents whose rule files can be written before they are installed. */
  const waiting = files.flatMap((f) => (f.agent && !f.agent.found ? [f.agent.label] : []))

  return (
    <Page
      route="agents"
      title={WORDS.page.agents}
      lede={W.lede}
      action={
        <Button id="rules-refresh" variant="outline" disabled={running} onClick={() => run({ action: "rules-refresh" }, { ok: W.refresh, empty: W.current })}>
          {W.refresh}
        </Button>
      }
    >
      {refused && <Problem text={refused} />}
      <AgentsList s={s} agents={agents} install={install} />

      <Block id="rules" title={W.rules}>
        <List>
          <Rules s={s} which="core" />
          <Rules s={s} which="personal" />
          {hasOwnRules(s) && <OwnRules makeProfiles={() => run({ action: "rules-profiles" }, { ok: W.makeProfiles })} />}
        </List>
      </Block>

      <MoreAgents
        absent={agents.absent}
        install={install}
        more={
          waiting.length > 0 && (
            <Row
              name={W.notInstalled}
              sub={`${W.writesFor} ${waiting.join(", ")}, ${W.notInstalledNote}`}
              action={
                <Button id="rules-setup" variant="outline" size="sm" disabled={running} onClick={() => run({ action: "rules-setup" }, { ok: W.setUp, empty: W.current })}>
                  {W.setUp}
                </Button>
              }
            />
          )
        }
      />
    </Page>
  )
}
