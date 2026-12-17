// hashstack control panel. Reads `status --json` through the local server and
// asks it to run CLI commands; it never changes anything by itself.
import { useEffect, useRef, useState } from "react"
import { CircleAlert, RefreshCw, Wand2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { TooltipProvider } from "@/components/ui/tooltip"
import { Sidebar } from "@/components/sidebar"
import { AgentsPanel, ConnectorsPanel } from "@/components/panels"
import { StackPanel } from "@/components/stack"
import { ExplorerPanel, useSkills, type Skills } from "@/components/explorer"
import { DeployPanel } from "@/components/deploy"
import { ActivitySheet, ConfirmDialog } from "@/components/overlays"
import { Setup } from "@/components/setup"
import { api } from "@/lib/hashstack"
import type { State } from "../../src/contract.ts"
import { PanelProvider, usePanel } from "@/lib/panel"
import { cn } from "@/lib/utils"

const TABS = ["agents", "stack", "skills", "connectors", "deploy"] as const
type Tab = (typeof TABS)[number]
const savedTab = (): Tab => {
  try {
    const t = localStorage.getItem("hashstack.tab")
    return TABS.includes(t as Tab) ? (t as Tab) : "agents"
  } catch {
    return "agents"
  }
}

function counts(s: State, skills: Skills): Record<Tab, string> {
  const found = s.agents.filter((a) => a.found)
  const released = s.stack.categories.filter((c) => !c.comingSoon)
  return {
    agents: `${found.filter((a) => a.rulesOk).length}/${found.length}`,
    stack: `${released.filter((c) => c.mode !== "off").length}/${released.length}`,
    skills: String(skills.skills.length),
    connectors: `${s.connectors.filter((c) => c.on).length}/${s.connectors.length}`,
    deploy: String(s.deploy.length),
  }
}
const LABELS: Record<Tab, string> = { agents: "Agents", stack: "Stack", skills: "All skills", connectors: "Connected apps", deploy: "Deploy targets" }

function Panel() {
  const { state: s, error, run, confirm, reload, running, activity } = usePanel()
  const skills = useSkills(s)
  const [tab, setTab] = useState<Tab>(savedTab)
  const [setupOpen, setSetupOpen] = useState(false)
  const booted = useRef(false)

  useEffect(() => {
    if (!s || booted.current) return
    booted.current = true
    if (!s.setup.done) setSetupOpen(true)
  }, [s])

  const choose = (t: Tab) => {
    setTab(t)
    try {
      localStorage.setItem("hashstack.tab", t)
    } catch {
      // Storage refused (private window): the tab just isn't remembered.
    }
  }
  const jump = (target: string) => {
    choose(target.startsWith("connector-") ? "connectors" : "stack")
    requestAnimationFrame(() => document.getElementById(target)?.scrollIntoView({ behavior: "smooth", block: "start" }))
  }

  async function closeSetup() {
    setSetupOpen(false)
    // Recorded so the setup doesn't open again; Setup in the top bar reopens it.
    try {
      await (await api("/api/action", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "setup-done" }) })).text()
    } catch {
      // Not recorded: setup opens again next launch, which is harmless.
    }
    reload()
  }

  async function refreshRules() {
    const ok = await confirm({
      title: "Refresh agent rules?",
      body: (
        <>
          <p>Refreshes hashstack's rules in each agent's rule file, after you edit your personal rules or update hashstack:</p>
          <ul className="list-disc pl-5">
            <li>
              <code>~/.claude/CLAUDE.md</code> gets import lines at the top
            </li>
            <li>
              <code>~/.codex/AGENTS.md</code> and <code>~/.gemini/GEMINI.md</code> get a marked block
            </li>
          </ul>
          <p>Only the hashstack lines change. A file without them gets them at the top.</p>
        </>
      ),
      ok: "Refresh",
    })
    if (ok != null) run("rules-refresh")
  }

  const fatal = error && (
    <p id="fatal" role="alert" className="m-4 flex items-center gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">
      <CircleAlert className="size-4 shrink-0" />
      {error}
    </p>
  )
  if (!s) return fatal
  const n = counts(s, skills)

  return (
    <>
      {setupOpen && <Setup s={s} onClose={closeSetup} />}
      <div className="grid min-h-svh md:grid-cols-[17.5rem_1fr]" inert={setupOpen || undefined}>
        <Sidebar s={s} onJump={jump} />
        <Tabs value={tab} onValueChange={(v) => choose(v as Tab)} className="min-w-0 gap-0">
          <header className="sticky top-0 z-20 flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-border bg-background/85 px-6 pt-3 backdrop-blur-md max-md:static">
            <TabsList variant="line" aria-label="Sections" id="tabs" className="h-10 flex-1 justify-start gap-1 overflow-x-auto [scrollbar-width:none] max-md:order-2 max-md:h-auto max-md:basis-full max-md:flex-wrap max-md:overflow-visible">
              {TABS.map((t) => (
                <TabsTrigger key={t} value={t} id={`tab-${t}`} aria-controls={`panel-${t}`} className="flex-none px-2.5 pb-2 max-md:h-9">
                  {LABELS[t]}
                  <span id={`count-${t}`} className="rounded-full bg-muted px-1.5 text-xs font-normal text-muted-foreground tabular-nums">
                    {n[t]}
                  </span>
                </TabsTrigger>
              ))}
            </TabsList>
            <div className="flex gap-2 pb-2.5 max-md:order-1 max-md:ml-auto max-md:pb-0">
              <Button id="setup-open" variant="ghost" size="sm" onClick={() => setSetupOpen(true)}>
                <Wand2 /> Setup
              </Button>
              <Button id="rules-refresh" variant="outline" size="sm" onClick={refreshRules} disabled={running}>
                <RefreshCw /> Refresh rules
              </Button>
            </div>
          </header>
          {fatal}
          {/* Room below the last card for the activity panel, which floats over the page's foot. */}
          <main className={cn("w-full max-w-4xl px-6 pt-6", activity ? "pb-[calc(45svh+2rem)]" : "pb-24")}>
            {/* Mounted while hidden, so state (and the e2e's #stack) exists before the tab is opened. */}
            <TabsContent value="agents" id="panel-agents" aria-labelledby="tab-agents" forceMount className="data-[state=inactive]:hidden">
              <AgentsPanel s={s} onRefreshRules={refreshRules} />
            </TabsContent>
            <TabsContent value="stack" id="panel-stack" aria-labelledby="tab-stack" forceMount className="data-[state=inactive]:hidden">
              <StackPanel s={s} />
            </TabsContent>
            <TabsContent value="skills" id="panel-skills" aria-labelledby="tab-skills" forceMount className="data-[state=inactive]:hidden">
              <ExplorerPanel s={s} data={skills} />
            </TabsContent>
            <TabsContent value="connectors" id="panel-connectors" aria-labelledby="tab-connectors" forceMount className="data-[state=inactive]:hidden">
              <ConnectorsPanel connectors={s.connectors} />
            </TabsContent>
            <TabsContent value="deploy" id="panel-deploy" aria-labelledby="tab-deploy" forceMount className="data-[state=inactive]:hidden">
              <DeployPanel s={s} />
            </TabsContent>
          </main>
        </Tabs>
      </div>
      <ConfirmDialog />
      <ActivitySheet />
    </>
  )
}

export default function App() {
  return (
    <PanelProvider>
      <TooltipProvider>
        <Panel />
      </TooltipProvider>
    </PanelProvider>
  )
}
