// The search palette (Ctrl K): finds a page, a category, a skill or an action
// and opens it. Skills come from the CLI (`skills --search`, as on All
// skills); a skill that is only offered isn't on disk, so it is found among
// the status's choices. An action opens its steps and asks; nothing runs
// from here directly.
import { useEffect, useState, type ReactNode } from "react"
import { Command } from "cmdk"
import { CircleAlert, Search } from "lucide-react"
import { useRows } from "@/components/all-skills"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { usePanel, type Ask, type Body } from "@/lib/panel"
import type { CardSkill, State } from "../../../src/contract.ts"
import { WORDS } from "../../../src/words.ts"

const W = WORDS.palette
/** The actions that need no argument, with the words their own page's button asks with. */
const ACTIONS: { label: string; body: Body; ask: Ask }[] = [
  { label: WORDS.agents.refresh, body: { action: "rules-refresh" }, ask: { ok: WORDS.agents.refresh, empty: WORDS.agents.current } },
  { label: WORDS.profiles.backUp, body: { action: "backup" }, ask: { ok: WORDS.profiles.backUp } },
]

const has = (text: string | null, needle: string) => (text ?? "").toLowerCase().includes(needle)

/** Opens the palette on Ctrl K (Cmd K on a Mac), unless another dialog is open. */
export function usePaletteKey(open: boolean, setOpen: (open: boolean) => void) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== "k" || !(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return
      e.preventDefault()
      if (open) setOpen(false)
      else if (!document.querySelector('[role="dialog"], [role="alertdialog"]')) setOpen(true)
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [open, setOpen])
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Command.Group heading={title} className="p-1.5 [&+&]:border-t [&+&]:border-border [&_[cmdk-group-heading]]:px-2.5 [&_[cmdk-group-heading]]:pt-1.5 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:text-muted-foreground">
      {children}
    </Command.Group>
  )
}

function Item({ id, name, mono, note, text, onPick }: { id: string; name: string; mono?: boolean; note?: string; text?: string | null; onPick: () => void }) {
  return (
    <Command.Item value={id} onSelect={onPick} className="cursor-default rounded-md px-2.5 py-2 text-sm data-[selected=true]:bg-primary/15">
      <span className="flex items-baseline justify-between gap-4">
        <span className={mono ? "min-w-0 font-mono wrap-anywhere" : "min-w-0"}>{name}</span>
        {note && <span className="shrink-0 text-xs text-muted-foreground">{note}</span>}
      </span>
      {text && <span className="block truncate text-[13px] text-muted-foreground">{text}</span>}
    </Command.Item>
  )
}

/** Skills on this computer, then the ones hashstack only offers. Mounted once something is typed, so opening the palette runs nothing. */
function Skills({ s, search, go }: { s: State; search: string; go: (hash: string) => void }) {
  const { rows, error, busy } = useRows({ search, state: "", scope: "", sort: "name" })
  const needle = search.toLowerCase()
  const offered = new Map<string, { route: string; skill: CardSkill }>()
  const offers = [...s.stack.categories.flatMap((c) => c.sources.map((source) => ({ route: `cat-${c.id}`, source }))), ...s.connectors.map((c) => ({ route: "connectors", source: c.source }))]
  for (const { route, source } of offers) {
    if (source.kind !== "skills-cli") continue
    for (const skill of source.skills) {
      if (skill.id === null && !offered.has(skill.ref) && [skill.name, skill.summary, skill.description].some((x) => has(x, needle))) offered.set(skill.ref, { route, skill })
    }
  }
  const found = busy ? [] : (rows ?? [])
  return (
    <>
      {(found.length > 0 || offered.size > 0) && (
        <Group title={W.skills}>
          {found.map((r) => (
            <Item
              key={r.id}
              id={r.id}
              name={r.name}
              mono
              note={r.state === "enabled" ? r.ownerLabel : r.stateLabel}
              text={r.installedTwice.length > 0 || r.where.scope !== "global" ? r.where.pathDisplay : r.description}
              onPick={() => go(`skills/${r.id}`)}
            />
          ))}
          {[...offered].map(([ref, { route, skill }]) => (
            <Item key={ref} id={ref} name={skill.name} mono note={WORDS.card.notInstalled} text={skill.summary ?? skill.description} onPick={() => go(`${route}/${ref}`)} />
          ))}
        </Group>
      )}
      {busy && (
        <p role="status" className="px-4 py-3 text-[13px] text-muted-foreground">
          {W.searching}
        </p>
      )}
      {error && !busy && (
        <p role="alert" className="flex gap-1.5 px-4 py-3 text-[13px] text-destructive">
          <CircleAlert className="mt-0.5 size-4 shrink-0" />
          {WORDS.skills.failed}: {error}
        </p>
      )}
      {!busy && !error && <Command.Empty className="px-4 py-6 text-center text-muted-foreground">{W.none}</Command.Empty>}
    </>
  )
}

function Results({ s, search, close }: { s: State; search: string; close: () => void }) {
  const { act, running } = usePanel()
  const needle = search.toLowerCase()
  const go = (hash: string) => {
    close()
    location.hash = hash
  }
  const pages = Object.entries(WORDS.page).filter(([, title]) => has(title, needle))
  const categories = s.stack.categories.filter((c) => has(c.title, needle) || (needle && has(c.description, needle)))
  const actions = running ? [] : ACTIONS.filter((a) => has(a.label, needle))
  return (
    <>
      {pages.length > 0 && (
        <Group title={W.pages}>
          {pages.map(([route, title]) => (
            <Item key={route} id={`page ${route}`} name={title} onPick={() => go(route)} />
          ))}
        </Group>
      )}
      {categories.length > 0 && (
        <Group title={WORDS.rail.categories}>
          {categories.map((c) => (
            <Item key={c.id} id={`category ${c.id}`} name={c.title} note={c.comingSoon ? WORDS.rail.later : c.modeTitle} text={has(c.title, needle) ? null : c.description} onPick={() => go(`cat-${c.id}`)} />
          ))}
        </Group>
      )}
      {actions.length > 0 && (
        <Group title={W.actions}>
          {actions.map((a) => (
            <Item
              key={a.label}
              id={`action ${a.label}`}
              name={a.label}
              onPick={() => {
                close()
                void act(a.body, a.ask)
              }}
            />
          ))}
        </Group>
      )}
      {needle && <Skills s={s} search={search} go={go} />}
    </>
  )
}

export function Palette({ s, open, onOpenChange }: { s: State; open: boolean; onOpenChange: (open: boolean) => void }) {
  const [typed, setTyped] = useState("")
  useEffect(() => setTyped(""), [open])
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent id="palette" showCloseButton={false} className="top-[12svh] translate-y-0 gap-0 overflow-hidden p-0 max-[440px]:max-w-[calc(100%-1.5rem)] sm:max-w-[600px]">
        <DialogTitle className="sr-only">{WORDS.ui.search}</DialogTitle>
        <DialogDescription className="sr-only">{W.how}</DialogDescription>
        {/* What matches is decided above and by the CLI, so cmdk only moves the highlight. */}
        <Command shouldFilter={false} loop label={WORDS.ui.search}>
          <div className="flex items-center gap-2.5 border-b border-border px-4">
            <Search className="size-4 shrink-0 text-muted-foreground" />
            <Command.Input autoFocus value={typed} onValueChange={setTyped} placeholder={WORDS.ui.search} className="h-12 min-w-0 flex-1 bg-transparent text-[15px] outline-none placeholder:text-muted-foreground" />
          </div>
          <Command.List className="max-h-[60svh] overflow-y-auto overscroll-contain">
            <Results s={s} search={typed.trim()} close={() => onOpenChange(false)} />
          </Command.List>
        </Command>
      </DialogContent>
    </Dialog>
  )
}
