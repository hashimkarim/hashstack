import { useState, type ReactNode } from "react"
import { ChevronRight, CircleCheck, CircleAlert, Copy, Check } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { Logo } from "@/components/logo"
import { logoId, plural, short } from "@/lib/hashstack"
import type { CardSource, Connector, State } from "../../../src/contract.ts"
import { WORDS } from "../../../src/words.ts"
import { usePanel } from "@/lib/panel"
import { cn } from "@/lib/utils"

/** A settings group: one bordered surface, rows divided by hairlines. */
export function Group({ id, children, className }: { id?: string; children: ReactNode; className?: string }) {
  return (
    <ul id={id} className={cn("divide-y divide-border overflow-hidden rounded-xl border border-border bg-card", className)}>
      {children}
    </ul>
  )
}

export function PanelHead({ title, hint, action }: { title: string; hint: ReactNode; action?: ReactNode }) {
  return (
    <div className="mb-4 flex items-end justify-between gap-4">
      <div className="flex flex-col gap-1">
        <h2 className="text-base font-semibold tracking-tight">{title}</h2>
        <p className="max-w-[62ch] text-sm text-muted-foreground">{hint}</p>
      </div>
      {action}
    </div>
  )
}

export function CopyButton({ text, label = "Copy" }: { text: string; label?: string }) {
  const [done, setDone] = useState(false)
  return (
    <Button
      type="button"
      variant="ghost"
      size="xs"
      aria-label={`${label} ${text}`}
      onClick={async () => {
        await navigator.clipboard.writeText(text)
        setDone(true)
        setTimeout(() => setDone(false), 1500)
      }}
    >
      {done ? <Check /> : <Copy />}
      {done ? "Copied" : label}
    </Button>
  )
}

// ------------------------------------------------------------ agents
export function AgentsPanel({ s, onRefreshRules }: { s: State; onRefreshRules: () => void }) {
  const files = new Map(s.rules.files.map((f) => [f.agent, f.path]))
  const found = s.agents.filter((a) => a.found)
  return (
    <>
      <PanelHead title="Agents" hint="The coding agents on this machine, and whether each one's rule file loads hashstack's rules." />
      {found.length ? (
        <Group id="agents">
          {found.map((a) => {
            const ok = a.rulesOk === true
            return (
              <li key={a.name} className="flex items-center gap-3 px-4 py-3">
                <Logo id={logoId(a.name)} />
                <div className="min-w-0 flex-1">
                  <h3 className="text-sm font-medium">{a.label}</h3>
                  <code className="block truncate font-mono text-xs text-muted-foreground">{files.get(a.name) ?? "Rules live in each project"}</code>
                </div>
                <span className={cn("flex items-center gap-1.5 text-sm", ok ? "text-muted-foreground" : "text-warn")}>
                  {ok ? <CircleCheck className="size-4 text-ok" /> : <CircleAlert className="size-4" />}
                  {a.rulesLabel}
                </span>
                {!ok && (
                  <Button size="sm" variant="outline" onClick={onRefreshRules}>
                    Set up rules
                  </Button>
                )}
              </li>
            )
          })}
        </Group>
      ) : (
        <Empty>No coding agents found on this machine. Setup can install Claude Code, Codex or Antigravity.</Empty>
      )}
    </>
  )
}

export function Empty({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-start gap-3 rounded-xl border border-dashed border-border px-5 py-8 text-sm text-muted-foreground">
      <p>{children}</p>
      {action}
    </div>
  )
}

// ------------------------------------------------------------ connectors
/** "Who (licence) — url" as a link to url. The licence is dropped: it is shown beside the credit. */
export function CreditLink({ credit }: { credit: string }) {
  const [full, url] = credit.split(" — ")
  const who = full.replace(/\s*\([^)]*\)$/, "")
  return url ? (
    <a href={url} target="_blank" rel="noreferrer" className="font-medium text-foreground underline-offset-3 hover:underline">
      {who}
    </a>
  ) : (
    <span className="font-medium text-foreground">{who}</span>
  )
}

function SourceDetail({ src }: { src: CardSource }) {
  if (src.kind === "skills-cli") {
    const present = src.skills.filter((sk) => sk.state === "enabled").length
    return (
      <div className="flex flex-col gap-2">
        <p className="text-xs text-muted-foreground">
          <CreditLink credit={src.credit} /> · {src.licence} · <span title={src.ref}>tested version {short(src.ref)}</span> · {present} of{" "}
          {plural(src.skills.length, "skill")} enabled
        </p>
        <ul className="flex flex-wrap gap-1">
          {src.skills.map((sk) => (
            <li key={sk.ref} title={WORDS.card[sk.state]}>
              <Badge variant={sk.state === "enabled" ? "secondary" : "outline"} className={cn("font-mono font-normal", sk.state !== "enabled" && "text-muted-foreground")}>
                {sk.name}
              </Badge>
            </li>
          ))}
        </ul>
      </div>
    )
  }
  return (
    <div className="flex flex-col gap-2 text-xs text-muted-foreground">
      <p>
        <CreditLink credit={src.credit} />
      </p>
      <p>{src.note.replace(/`/g, "")}</p>
      <p>Set up by hand: the page can't do this step for you.</p>
    </div>
  )
}

function ConnectorRow({ c }: { c: Connector }) {
  const { run, confirm, running } = usePanel()
  const auto = c.source.kind === "skills-cli"
  const verb = c.on ? "Turn off" : auto ? "Turn on" : "Mark as connected"
  async function ask() {
    const src = c.source
    const body = c.on
      ? auto
        ? "Its skills are disabled: moved where no agent reads them, so turning it on again is instant and works offline."
        : "This removes it from your hashstack config. Undo its steps the way you did them."
      : src.kind === "skills-cli"
        ? `Installs ${plural(src.skills.length, "skill")} from ${src.repo} at ${short(src.ref)} into ~/.agents/skills, for every agent.`
        : `Nothing is installed from here. hashstack records it as connected; follow the steps under "How to install" yourself.`
    if ((await confirm({ title: `${verb} ${c.title}?`, body, ok: verb })) != null) run(c.on ? "connector-off" : "connector-on", c.name)
  }
  return (
    <li id={`connector-${c.name}`} className="scroll-mt-24 px-4 py-3.5">
      <div className="flex items-start gap-4">
        <div className="min-w-0 flex-1">
          <h3 className="text-sm font-medium">{c.title}</h3>
          <p className="mt-0.5 max-w-[66ch] text-sm text-muted-foreground">{c.description}</p>
        </div>
        {/* Controlled by the server's state: the switch moves only after the action finishes and the page reloads. */}
        <Switch checked={c.on} disabled={running} aria-label={`${verb} ${c.title}`} title={verb} onCheckedChange={ask} className="mt-0.5" />
      </div>
      <Collapsible className="group/details mt-2">
        <CollapsibleTrigger className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
          <ChevronRight className="size-3.5 transition-transform group-data-[state=open]/details:rotate-90" />
          {auto ? "What it installs" : "How to install"}
        </CollapsibleTrigger>
        <CollapsibleContent className="mt-3 flex flex-col gap-4 border-l border-border pl-4">
          <SourceDetail src={c.source} />
        </CollapsibleContent>
      </Collapsible>
    </li>
  )
}

export function ConnectorsPanel({ connectors }: { connectors: Connector[] }) {
  return (
    <>
      <PanelHead title="Connected apps" hint="Other apps that plug into your agents. Off unless you turn them on." />
      <Group id="connectors">
        {connectors.map((c) => (
          <ConnectorRow key={c.name} c={c} />
        ))}
      </Group>
    </>
  )
}
