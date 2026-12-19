// hashstack control panel: the frame from mockup C2 (a top bar, the rail and
// one page per route in the URL fragment). It reads `status --json` through
// the local server and asks it to run CLI commands; it never changes anything
// by itself.
import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react"
import { CircleAlert, Moon, Search, Sun } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"
import { ActivitySheet } from "@/components/activity"
import { AllSkills } from "@/components/all-skills"
import { CategoryPage } from "@/components/category"
import { ConfirmDialog } from "@/components/confirm-steps"
import { AgentsPage } from "@/components/agents"
import { ConnectedAppsPage } from "@/components/connected-apps"
import { DeployPage } from "@/components/deploy-targets"
import { SkillDetails } from "@/components/details"
import { UnsavedDrawer } from "@/components/drawer"
import { HealthPage } from "@/components/health"
import { Home } from "@/components/home"
import { Palette, usePaletteKey } from "@/components/palette"
import { SetupPage } from "@/components/setup"
import { PluginsPage } from "@/components/plugins"
import { ProfilesPage } from "@/components/profiles"
import { UpdatesPage } from "@/components/updates"
import { useCategorySwitch } from "@/lib/category"
import { PanelProvider, usePanel, useStatus } from "@/lib/panel"
import { setTheme, useTheme } from "@/lib/theme"
import { useUnsaved } from "@/lib/unsaved"
import { cn } from "@/lib/utils"
import type { Category, State } from "../../src/contract.ts"
import { WORDS } from "../../src/words.ts"

type PageId = keyof typeof WORDS.page
/** The rail, verbatim from mockup C2: Home and agents, the categories (from status, in manifest order), then two groups. */
const COMPUTER: PageId[] = ["skills", "plugins", "connectors", "profiles", "deploy"]
const UPKEEP: PageId[] = ["updates", "health", "setup"]

// ---------------------------------------------------------------- routes

/** A route is the URL fragment: `#skills`, or `#cat-<category>` for a category's page. Anything else is Home. `/<id or ref>` after it opens that skill's details over the page. */
const subscribe = (l: () => void) => {
  window.addEventListener("hashchange", l)
  return () => window.removeEventListener("hashchange", l)
}
const useRoute = () => useSyncExternalStore(subscribe, () => location.hash.slice(1))

type Page = { route: string; title: string }
function pageOf(route: string, s: State): Page {
  if (route.startsWith("cat-")) {
    const c = s.stack.categories.find((x) => `cat-${x.id}` === route)
    if (c) return { route, title: c.title }
  }
  if (Object.hasOwn(WORDS.page, route)) return { route, title: WORDS.page[route as PageId] }
  return { route: "home", title: WORDS.page.home }
}

// ---------------------------------------------------------------- frame

function TopBar({ openDrawer, openPalette }: { openDrawer: () => void; openPalette: () => void }) {
  const theme = useTheme()
  const count = useUnsaved().length
  const next = theme === "dark" ? "light" : "dark"
  return (
    <header className="sticky top-0 z-20 col-span-full flex h-14 items-center gap-3 border-b border-border bg-sidebar px-4 max-[760px]:static max-[760px]:h-auto max-[760px]:flex-wrap max-[760px]:gap-2 max-[760px]:px-3 max-[760px]:py-2">
      <a href="#home" className="flex w-48 flex-none items-center gap-2.5 text-[15px] font-semibold no-underline max-[760px]:w-auto">
        <span aria-hidden="true" className="grid grid-cols-[repeat(3,4px)] items-end gap-0.5">
          <i className="block h-2 rounded-[1px] bg-primary" />
          <i className="block h-3.5 rounded-[1px] bg-primary opacity-75" />
          <i className="block h-[11px] rounded-[1px] bg-primary opacity-50" />
        </span>
        hashstack
      </a>
      <button
        id="search"
        type="button"
        aria-keyshortcuts="Control+K Meta+K"
        onClick={openPalette}
        className="flex h-[34px] max-w-[520px] flex-1 items-center gap-2.5 rounded-lg border border-border bg-background px-2.5 text-left text-sm text-muted-foreground hover:border-input hover:text-foreground max-[760px]:order-3 max-[760px]:max-w-none max-[760px]:basis-full"
      >
        <Search className="size-4 shrink-0" />
        <span className="truncate">{WORDS.ui.search}</span>
        <kbd aria-hidden="true" className="ml-auto shrink-0 font-sans text-xs max-[760px]:hidden">
          {navigator.platform.startsWith("Mac") ? "⌘K" : "Ctrl K"}
        </kbd>
      </button>
      <div className="ml-auto flex items-center gap-2">
        {/* The Unsaved-changes drawer opens from here; with nothing unsaved it stays quiet. */}
        <Button id="unsaved" variant="outline" disabled={count === 0} onClick={openDrawer} className="h-8 gap-2 disabled:opacity-100 disabled:text-muted-foreground">
          <span className={count ? "max-[440px]:sr-only" : undefined}>{WORDS.ui.unsavedChanges}</span>
          <span
            id="unsaved-count"
            className={count ? "inline-grid h-5 min-w-5 place-items-center rounded-full bg-primary px-1.5 text-xs font-semibold text-primary-foreground tabular-nums" : "text-xs tabular-nums"}
          >
            {count}
          </span>
        </Button>
        <Button id="theme" variant="ghost" size="icon" className="size-[34px]" aria-label={next === "light" ? WORDS.ui.themeLight : WORDS.ui.themeDark} onClick={() => setTheme(next)}>
          {theme === "dark" ? <Sun /> : <Moon />}
        </Button>
      </div>
    </header>
  )
}

function RailLink({ route, current, label, tag, className }: { route: string; current: string; label: string; tag?: string; className?: string }) {
  return (
    <a
      id={`nav-${route}`}
      href={`#${route}`}
      aria-current={route === current ? "page" : undefined}
      className={cn(
        "flex items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-muted-foreground no-underline hover:bg-sidebar-accent hover:text-sidebar-accent-foreground aria-[current=page]:bg-sidebar-accent aria-[current=page]:font-medium aria-[current=page]:text-sidebar-accent-foreground aria-[current=page]:shadow-[inset_2px_0_0_var(--primary)] max-[760px]:whitespace-nowrap max-[760px]:aria-[current=page]:shadow-[inset_0_-2px_0_var(--primary)]",
        className,
      )}
    >
      <span>{label}</span>
      {tag && <span className="text-xs tabular-nums max-[760px]:hidden">{tag}</span>}
    </a>
  )
}

/** A category's page and its On/Off switch beside it. At 400 px the rail is one scrolling row of links only. */
function RailCategory({ c, current }: { c: Category; current: string }) {
  const { running } = usePanel()
  const { on, turn } = useCategorySwitch(c)
  return (
    <div className="relative">
      <RailLink route={`cat-${c.id}`} current={current} label={c.title} className="pr-12 max-[760px]:pr-2.5" />
      <Switch id={`switch-${c.id}`} size="sm" className="absolute top-1/2 right-2.5 -translate-y-1/2 max-[760px]:hidden" checked={on} disabled={running} aria-label={c.title} onCheckedChange={turn} />
    </div>
  )
}

function RailGroup({ label, children }: { label?: string; children: ReactNode }) {
  return (
    <div className="flex flex-col [&+&]:mt-[18px] max-[760px]:flex-row max-[760px]:gap-0.5 max-[760px]:[&+&]:mt-0 max-[760px]:[&+&]:border-l max-[760px]:[&+&]:border-border max-[760px]:[&+&]:pl-1.5">
      {label && <div className="px-2.5 pb-1.5 text-xs leading-[1.55] text-muted-foreground max-[760px]:hidden">{label}</div>}
      {children}
    </div>
  )
}

function Rail({ s, current }: { s: State; current: string }) {
  // At 400 px the rail is one scrolling row: keep the current page's link in view, also when the window narrows.
  useEffect(() => {
    const show = () => {
      document.getElementById(`nav-${current}`)?.scrollIntoView({ block: "nearest", inline: "nearest" })
    }
    show()
    const narrow = window.matchMedia("(max-width: 760px)")
    narrow.addEventListener("change", show)
    return () => narrow.removeEventListener("change", show)
  }, [current])
  return (
    <nav
      id="rail"
      aria-label="Pages"
      className="sticky top-14 h-[calc(100svh-3.5rem)] overflow-auto border-r border-border bg-sidebar px-2.5 py-3.5 max-[760px]:top-0 max-[760px]:z-[15] max-[760px]:flex max-[760px]:h-auto max-[760px]:gap-1 max-[760px]:scroll-px-2 max-[760px]:overflow-x-auto max-[760px]:border-r-0 max-[760px]:border-b max-[760px]:px-2 max-[760px]:py-1.5"
    >
      <RailGroup>
        <RailLink route="home" current={current} label={WORDS.page.home} />
        <RailLink route="agents" current={current} label={WORDS.page.agents} />
      </RailGroup>
      <RailGroup label={WORDS.rail.categories}>
        {s.stack.categories.map((c) =>
          c.comingSoon ? <RailLink key={c.id} route={`cat-${c.id}`} current={current} label={c.title} tag={WORDS.rail.later} /> : <RailCategory key={c.id} c={c} current={current} />,
        )}
      </RailGroup>
      <RailGroup label={WORDS.rail.computer}>
        {COMPUTER.map((p) => (
          <RailLink key={p} route={p} current={current} label={WORDS.page[p]} />
        ))}
      </RailGroup>
      <RailGroup label={WORDS.rail.upkeep}>
        {UPKEEP.map((p) => (
          <RailLink key={p} route={p} current={current} label={WORDS.page[p]} />
        ))}
      </RailGroup>
    </nav>
  )
}

function Panel() {
  const { status: s, error } = useStatus()
  const [hash, skill] = useRoute().split("/")
  const [drawer, setDrawer] = useState(false)
  const [palette, setPalette] = useState(false)
  usePaletteKey(palette, setPalette)
  // The first run opens Setup, and pins it in the URL: `setup.done` turns true at setup's first write, and must not close it.
  const firstRun = hash === "" && s?.setup.done === false
  useEffect(() => {
    if (firstRun) location.replace("#setup")
  }, [firstRun])
  const route = firstRun ? "setup" : hash
  const fatal = error && (
    <p id="fatal" role="alert" className="m-4 flex items-center gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">
      <CircleAlert className="size-4 shrink-0" />
      {error}
    </p>
  )
  if (!s) return fatal
  const page = pageOf(route, s)
  const category = s.stack.categories.find((c) => `cat-${c.id}` === page.route)
  return (
    <div className="grid min-h-svh grid-cols-[224px_minmax(0,1fr)] text-[14.5px] leading-[1.55] grid-rows-[56px_1fr] max-[760px]:grid-cols-[minmax(0,1fr)] max-[760px]:grid-rows-[auto_auto_1fr]">
      <TopBar openDrawer={() => setDrawer(true)} openPalette={() => setPalette(true)} />
      <Rail s={s} current={page.route} />
      <main className="min-w-0 px-10 pt-9 pb-24 max-[760px]:px-4 max-[760px]:pt-6 max-[760px]:pb-[72px]">
        {fatal}
        {page.route === "home" ? (
          <Home s={s} />
        ) : category ? (
          <CategoryPage key={category.id} s={s} c={category} />
        ) : page.route === "skills" ? (
          <AllSkills s={s} />
        ) : page.route === "plugins" ? (
          <PluginsPage />
        ) : page.route === "connectors" ? (
          <ConnectedAppsPage s={s} />
        ) : page.route === "deploy" ? (
          <DeployPage s={s} />
        ) : page.route === "agents" ? (
          <AgentsPage s={s} />
        ) : page.route === "profiles" ? (
          <ProfilesPage s={s} />
        ) : page.route === "updates" ? (
          <UpdatesPage />
        ) : page.route === "health" ? (
          <HealthPage />
        ) : (
          <SetupPage s={s} />
        )}
      </main>
      <Palette s={s} open={palette} onOpenChange={setPalette} />
      <UnsavedDrawer open={drawer} onOpenChange={setDrawer} />
      <SkillDetails skill={skill} close={() => (location.hash = page.route)} />
    </div>
  )
}

export default function App() {
  return (
    <PanelProvider>
      <Panel />
      <ConfirmDialog />
      <ActivitySheet />
    </PanelProvider>
  )
}
