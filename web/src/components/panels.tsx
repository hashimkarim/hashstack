import { useState, type ReactNode } from "react"
import { ChevronRight, CircleCheck, CircleAlert, Copy, Check } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { Logo } from "@/components/logo"
import { AGENT_NAMES, logoId, plural, RULES_TEXT, rulesOk, short, type Install, type Item, type Kind, type State } from "@/lib/hashstack"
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
export function AgentsPanel({ s, onRewire }: { s: State; onRewire: () => void }) {
  const files = new Map(s.rules.files.map((f) => [f.agent, f.path]))
  const found = s.agents.filter((a) => a.found)
  return (
    <>
      <PanelHead title="Agents" hint="The coding agents on this machine, and whether each one's rule file loads hashstack." />
      {found.length ? (
        <Group id="agents">
          {found.map((a) => {
            const ok = rulesOk(a.rules)
            return (
              <li key={a.name} className="flex items-center gap-3 px-4 py-3">
                <Logo id={logoId(a.name)} />
                <div className="min-w-0 flex-1">
                  <h3 className="text-sm font-medium">{AGENT_NAMES[a.name] ?? a.name}</h3>
                  <code className="block truncate font-mono text-xs text-muted-foreground">{files.get(a.name) ?? "Rules live in each project"}</code>
                </div>
                <span className={cn("flex items-center gap-1.5 text-sm", ok ? "text-muted-foreground" : "text-warn")}>
                  {ok ? <CircleCheck className="size-4 text-ok" /> : <CircleAlert className="size-4" />}
                  {RULES_TEXT[a.rules] ?? a.rules}
                </span>
                {!ok && (
                  <Button size="sm" variant="outline" onClick={onRewire}>
                    Wire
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

// ------------------------------------------------------------ bundles and connectors
function CreditLink({ credit }: { credit: string }) {
  const [who, url] = credit.split(" — ")
  return url ? (
    <a href={url} target="_blank" rel="noreferrer" className="font-medium text-foreground underline-offset-3 hover:underline">
      {who}
    </a>
  ) : (
    <span className="font-medium text-foreground">{credit}</span>
  )
}

function InstallDetail({ e }: { e: Install }) {
  if (e.kind === "skills-cli") {
    const present = e.skills.filter((sk) => sk.present).length
    return (
      <div className="flex flex-col gap-2">
        <p className="text-xs text-muted-foreground">
          <CreditLink credit={e.credit} />
          {e.ref && <span title={e.ref}> · pinned at {short(e.ref)}</span>} · {present} of {plural(e.skills.length, "skill")} installed
        </p>
        <ul className="flex flex-wrap gap-1">
          {e.skills.map((sk) => (
            <li key={sk.name} title={sk.present ? "installed" : "not installed"}>
              <Badge variant={sk.present ? "secondary" : "outline"} className={cn("font-mono font-normal", !sk.present && "text-muted-foreground")}>
                {sk.name}
              </Badge>
            </li>
          ))}
        </ul>
      </div>
    )
  }
  const step = e.kind === "claude-plugin" ? `claude plugin install ${e.source}` : null
  return (
    <div className="flex flex-col gap-2 text-xs text-muted-foreground">
      <p>
        <CreditLink credit={e.credit} />
      </p>
      {e.note && <p>{e.note.replace(/`/g, "")}</p>}
      {step && (
        <div className="flex items-center justify-between gap-2 rounded-md border border-border bg-muted px-2.5 py-1">
          <code className="font-mono text-foreground">{step}</code>
          <CopyButton text={step} />
        </div>
      )}
      <p>{e.kind === "claude-plugin" ? "Installed through Claude Code's plugin system." : "Installed by hand: the page can't do this step for you."}</p>
    </div>
  )
}

const markVerb = (kind: Kind) => (kind === "connector" ? "Mark as connected" : "Mark as on")

function useToggle() {
  const { run, confirm } = usePanel()
  async function askOn(b: Item, kind: Kind) {
    const cmd = kind === "connector" ? "connect" : "enable"
    const auto = b.installs.some((e) => e.kind !== "manual")
    // With nothing to install automatically, the action only records it as on.
    const verb = auto ? (kind === "connector" ? "Connect" : "Turn on") : markVerb(kind)
    const body: ReactNode[] = []
    for (const e of b.installs) {
      if (e.kind === "skills-cli")
        body.push(`Installs ${plural(e.skills.length, "skill")} from ${e.source}${e.ref ? ` at ${short(e.ref)}` : ""} into ~/.agents/skills, for every agent.`)
      else if (e.kind === "claude-plugin") body.push(`Runs claude plugin install ${e.source}.`)
    }
    const manual = b.installs.filter((e) => e.kind === "manual")
    if (manual.length)
      body.push(
        auto
          ? `${manual.map((e) => e.source).join(", ")} can't be installed from here. Follow the steps under "How to install".`
          : `Nothing is installed from here. hashstack records it as on; follow the steps under "How to install" yourself.`,
      )
    const title = auto ? `${verb} ${b.title}?` : `Mark ${b.title} as ${kind === "connector" ? "connected" : "on"}?`
    if ((await confirm({ title, body: body.map((t, i) => <p key={i}>{t}</p>), ok: verb })) != null) run(cmd, b.name)
  }
  async function askOff(b: Item, kind: Kind) {
    const cmd = kind === "connector" ? "disconnect" : "disable"
    const verb = kind === "connector" ? "Disconnect" : "Turn off"
    const ok = await confirm({
      title: `${verb} ${b.title}?`,
      body: "This removes it from your hashstack config. Installed skills stay until you remove them; the output will show the command to do that.",
      ok: verb,
    })
    if (ok != null) run(cmd, b.name)
  }
  return { askOn, askOff }
}

function ItemRow({ b, kind }: { b: Item; kind: Kind }) {
  const { running } = usePanel()
  const { askOn, askOff } = useToggle()
  const auto = b.installs.some((e) => e.kind !== "manual")
  const verb = b.on ? (kind === "connector" ? "Disconnect" : "Turn off") : auto ? (kind === "connector" ? "Connect" : "Turn on") : markVerb(kind)
  return (
    <li id={`${kind}-${b.name}`} className="scroll-mt-24 px-4 py-3.5">
      <div className="flex items-start gap-4">
        <div className="min-w-0 flex-1">
          <h3 className="flex items-center gap-2 text-sm font-medium">
            {b.title}
            {b.comingSoon && <Badge variant="outline">Coming soon</Badge>}
          </h3>
          <p className="mt-0.5 max-w-[66ch] text-sm text-muted-foreground">{b.description}</p>
        </div>
        {/* Controlled by the server's state: the switch moves only after the action finishes and the page reloads. */}
        <Switch
          checked={b.on}
          disabled={b.comingSoon || running}
          aria-label={`${verb} ${b.title}`}
          title={b.comingSoon ? "Coming soon" : verb}
          onCheckedChange={() => (b.on ? askOff(b, kind) : askOn(b, kind))}
          className="mt-0.5"
        />
      </div>
      <Collapsible className="group/details mt-2">
        <CollapsibleTrigger className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
          <ChevronRight className="size-3.5 transition-transform group-data-[state=open]/details:rotate-90" />
          {auto ? "What it installs" : "How to install"}
        </CollapsibleTrigger>
        <CollapsibleContent className="mt-3 flex flex-col gap-4 border-l border-border pl-4">
          {b.installs.map((e, i) => (
            <InstallDetail key={i} e={e} />
          ))}
        </CollapsibleContent>
      </Collapsible>
    </li>
  )
}

export function ItemsPanel({ items, kind }: { items: Item[]; kind: Kind }) {
  return (
    <>
      <PanelHead
        title={kind === "bundle" ? "Bundles" : "Connectors"}
        hint={
          kind === "bundle"
            ? "Skill packs for kinds of work. Turn on only what you do."
            : "Other apps that plug into your agents. Off unless you connect them."
        }
      />
      <Group id={kind === "bundle" ? "bundles" : "connectors"}>
        {items.map((b) => (
          <ItemRow key={b.name} b={b} kind={kind} />
        ))}
      </Group>
    </>
  )
}
