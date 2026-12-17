import { Archive, Check, ChevronsUpDown, FilePlus2, Save, Trash2 } from "lucide-react"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { PlanBody } from "@/components/stack"
import { fmt, plural, previewAction } from "@/lib/hashstack"
import { WORDS } from "../../../src/words.ts"
import type { Layer, Preview, State } from "../../../src/contract.ts"
import { usePanel } from "@/lib/panel"
import { cn } from "@/lib/utils"

export function Mark({ className }: { className?: string }) {
  // Three stacked layers: the core, categories, connectors.
  return (
    <span aria-hidden="true" className={cn("inline-flex flex-col gap-[3px]", className)}>
      <i className="block h-[3px] w-4 rounded-full bg-core" />
      <i className="block h-[3px] w-4 rounded-full bg-category" />
      <i className="block h-[3px] w-4 rounded-full bg-connector" />
    </span>
  )
}

const SWATCH: Record<Layer["kind"], string> = {
  core: "bg-core",
  overlay: "bg-core/50",
  category: "bg-category",
  connector: "bg-connector",
  own: "bg-own",
}

// Each category gets its own shade of the category colour, so neighbours in the bar stay apart.
const CATEGORY_SHADES = ["bg-category", "bg-category/55", "bg-category/75", "bg-category/35", "bg-category/85", "bg-category/45"]

function Stack({ s, onJump }: { s: State; onJump: (target: string) => void }) {
  const ls = s.layers
  const total = ls.reduce((n, l) => n + l.tokens, 0)
  // Keyed by the category's place in the manifest, so a category keeps its shade as sizes change.
  const shade = (l: Layer) => CATEGORY_SHADES[Math.max(0, s.stack.categories.findIndex((c) => c.id === l.name)) % CATEGORY_SHADES.length]
  const swatch = (l: Layer) => (l.kind === "category" ? shade(l) : SWATCH[l.kind])
  return (
    <section aria-labelledby="stack-title" className="flex flex-col gap-3">
      <h2 id="stack-title" className="text-xs font-medium text-muted-foreground">
        Loaded into every session
      </h2>
      <p id="total" className="text-sm text-muted-foreground">
        <strong className="text-2xl font-semibold tracking-tight text-foreground tabular-nums">≈ {fmt(total)}</strong> tokens
      </p>
      {/* One bar, the core first: each layer is as wide as its share of the bill. */}
      <div id="bar" aria-hidden="true" className="flex h-2 gap-px overflow-hidden rounded-full bg-muted">
        {ls.map((l) => (
          <span key={l.label} className={swatch(l)} style={{ flexGrow: l.bytes }} title={`${l.label}: ≈ ${fmt(l.tokens)} tokens`} />
        ))}
      </div>
      <ol id="column" aria-label={`About ${fmt(total)} tokens loaded into every session`} className="flex flex-col gap-0.5 text-sm">
        {ls.map((l) => (
          <li key={l.label} className="flex items-center gap-2 py-0.5">
            <span className={cn("size-2 shrink-0 rounded-[3px]", swatch(l))} />
            <span className="min-w-0 flex-1 truncate">
              {l.name ? (
                <button type="button" className="hover:underline underline-offset-3" onClick={() => onJump(`${l.kind}-${l.name}`)}>
                  {l.label}
                </button>
              ) : (
                l.label
              )}
              {l.skills != null && <span className="text-muted-foreground"> {plural(l.skills, "skill")}</span>}
            </span>
            <span className="text-muted-foreground tabular-nums">{fmt(l.tokens)}</span>
          </li>
        ))}
      </ol>
      <Collapsible>
        <CollapsibleTrigger className="text-xs text-muted-foreground underline-offset-3 hover:text-foreground hover:underline">
          What's counted
        </CollapsibleTrigger>
        <CollapsibleContent className="pt-2 text-xs leading-relaxed text-muted-foreground">
          Agents read this before your first message, so smaller is faster and cheaper. It counts hashstack's rules, your personal rules, and the
          descriptions of skills in <code className="font-mono">~/.agents/skills</code> and <code className="font-mono">~/.claude/skills</code>.
          Plugin skills, MCP servers and the rest of your rule files aren't counted, so the real total is higher.
        </CollapsibleContent>
      </Collapsible>
    </section>
  )
}

/** What a switch does besides the rule files, in one line: "enables 2, disables 4, downloads 1, disables 1 plugin", in the order the steps are listed. */
function switchSummary(p: Preview): string {
  const { ops } = p
  const count = (op: string) => ops.filter((o) => o.op === op).length
  const plugins = (on: boolean) => ops.filter((o) => o.op === "plugin" && o.enabled === on).length
  const parts = [
    count("enable") && `enables ${count("enable")}`,
    count("disable") && `disables ${count("disable")}`,
    count("install") && `downloads ${ops.reduce((n, o) => n + (o.op === "install" ? (o.names?.length ?? 0) : 0), 0)}`,
    plugins(true) && `enables ${plural(plugins(true), "plugin")}`,
    plugins(false) && `disables ${plural(plugins(false), "plugin")}`,
  ].filter(Boolean)
  return parts.length ? `Swaps the rule files, then ${parts.join(", ")}.` : "Swaps the rule files; nothing else changes."
}

function Profiles({ s }: { s: State }) {
  const { run, confirm, running, fail } = usePanel()
  const { profiles, backups } = s.rules
  const last = backups.at(-1)

  async function newProfile(empty: boolean) {
    const name = await confirm({
      title: empty ? "New empty profile" : "Save current setup as a profile",
      body: empty
        ? "A profile with no rule files or skill choices. Switching to it leaves your skills as they are; then set up or write the rules you want."
        : "Stores your rule files, category picks, disabled skills and plugin switches under this name, and makes it the active profile.",
      ok: empty ? "Create" : "Save",
      input: { label: "Profile name", placeholder: "work" },
    })
    if (name == null) return
    if (!new RegExp(s.profileRules.name).test(name)) return fail("Profile names are lowercase letters, digits and dashes, like work or my-setup.")
    run(empty ? "profile-new" : "profile-save", name, empty ? { empty: true } : {})
  }
  async function switchTo(name: string) {
    let plan: Preview
    try {
      plan = await previewAction({ action: "profile-use", name })
    } catch (err) {
      return fail(`Couldn't preview the switch: ${(err as Error).message}`)
    }
    const ok = await confirm({
      title: `Switch to ${name}?`,
      body: (
        // Left-aligned at every width: a list of skill names reads badly centred.
        <div className="flex flex-col gap-2 text-left">
          <p id="switch-summary">{switchSummary(plan)}</p>
          <PlanBody p={plan} empty="" />
        </div>
      ),
      ok: "Switch",
    })
    if (ok != null) run("profile-use", name)
  }
  async function remove(name: string) {
    const ok = await confirm({
      title: `Remove ${name}?`,
      body: "Deletes this saved profile. Your live files, skills and backups are untouched.",
      ok: "Remove",
      destructive: true,
    })
    if (ok != null) run("profile-remove", name)
  }
  const others = profiles.list.filter((p) => p.name !== profiles.active)

  return (
    <section aria-labelledby="profiles-title" className="flex flex-col gap-2">
      <h2 id="profiles-title" className="px-1 text-xs font-medium text-muted-foreground">
        Profile
      </h2>
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger
          id="profiles"
          disabled={running}
          className="flex w-full items-center gap-3 rounded-lg border border-sidebar-border bg-background px-3 py-2 text-left outline-none hover:bg-sidebar-accent focus-visible:ring-3 focus-visible:ring-ring/50 data-[state=open]:bg-sidebar-accent disabled:opacity-60"
        >
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-medium">{profiles.active ?? "None yet"}</span>
            <span className="block truncate text-xs text-muted-foreground">
              {last ? `Backed up ${last.id.slice(0, 16).replace("T", " ")}` : "No backup yet"}
            </span>
          </span>
          <ChevronsUpDown className="size-4 text-muted-foreground" />
        </DropdownMenuTrigger>
        <DropdownMenuContent side="top" align="start" className="w-(--radix-dropdown-menu-trigger-width)">
          {profiles.list.length || profiles.examples.length ? (
            <DropdownMenuGroup>
              <DropdownMenuLabel>Switch profile</DropdownMenuLabel>
              {profiles.list.map((p) => {
                const active = p.name === profiles.active
                return (
                  <DropdownMenuItem
                    key={p.name}
                    disabled={active}
                    title={p.agents.length ? `Rules for ${p.agents.map((a) => WORDS.agent[a as keyof typeof WORDS.agent] ?? a).join(", ")}` : "No rule files"}
                    onSelect={() => switchTo(p.name)}
                    className="data-disabled:opacity-100"
                  >
                    <Check className={cn("text-primary", !active && "invisible")} />
                    <span className="flex-1">{p.name}</span>
                    {active && <span className="text-xs text-muted-foreground">Active</span>}
                  </DropdownMenuItem>
                )
              })}
              {profiles.examples.map((name) => (
                <DropdownMenuItem key={name} title="Core rules only, every category off" onSelect={() => switchTo(name)}>
                  <Check className="invisible" />
                  <span className="flex-1">{name}</span>
                  <span className="text-xs text-muted-foreground">Example</span>
                </DropdownMenuItem>
              ))}
            </DropdownMenuGroup>
          ) : (
            <p className="px-2 py-1.5 text-xs text-muted-foreground">
              No profiles yet. Save your current setup as one, then make more to switch between setups.
            </p>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => newProfile(false)}>
            <Save /> Save current as profile
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => newProfile(true)}>
            <FilePlus2 /> New empty profile
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => run("backup")}>
            <Archive /> {last ? `Back up now (last ${plural(last.files, "file")})` : "Back up now"}
          </DropdownMenuItem>
          {others.length > 0 && (
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>
                <Trash2 /> Remove a profile
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent>
                {others.map((p) => (
                  <DropdownMenuItem key={p.name} variant="destructive" onSelect={() => remove(p.name)}>
                    {p.name}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </section>
  )
}

export function Sidebar({ s, onJump }: { s: State; onJump: (target: string) => void }) {
  return (
    <aside className="flex flex-col gap-8 border-sidebar-border bg-sidebar p-5 text-sidebar-foreground md:sticky md:top-0 md:h-svh md:overflow-y-auto md:border-r">
      <div className="flex items-center gap-2.5">
        <Mark />
        <span className="font-semibold tracking-tight">hashstack</span>
      </div>
      <Stack s={s} onJump={onJump} />
      <div className="md:mt-auto">
        <Profiles s={s} />
      </div>
    </aside>
  )
}
