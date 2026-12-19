// The one skill row: its name (a link to its details), one short description,
// one On/Off switch, and any notes under it, each with at most one button.
// Used by the category page, and by Connected apps without the switch: an
// app's skills turn on and off with the app.
import { Button } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"
import { usePanel } from "@/lib/panel"
import { cn } from "@/lib/utils"
import { WORDS } from "../../../src/words.ts"

/** Something to know about a skill, with its one fix when there is one. */
export type Note = { text: string; warn?: boolean; fix?: { label: string; done: boolean; run: () => void } }

/** A switch with its On or Off beside it. It waits while an action runs: an Apply may be sending the very change it would take back. */
export const OnOff = ({ label, on, onSwitch }: { label: string; on: boolean; onSwitch: (on: boolean) => void }) => (
  <span className="flex items-center gap-2.5">
    <Switch aria-label={label} checked={on} disabled={usePanel().running} onCheckedChange={onSwitch} />
    <span aria-hidden="true" className="w-6 text-[13px] text-muted-foreground">
      {on ? WORDS.switch.on : WORDS.switch.off}
    </span>
  </span>
)

export function SkillRow(props: {
  name: string
  /** Where its details open: `#<page>/<id or ref>`. */
  href: string
  text: string | null
  on?: boolean
  /** Its switch differs from what is applied. */
  unsaved?: boolean
  notes: Note[]
  /** Without it the row has no switch. */
  onSwitch?: (on: boolean) => void
}) {
  const { name, href, text, on, unsaved, notes, onSwitch } = props
  return (
    <li
      data-skill={name}
      className={cn("grid grid-cols-[minmax(0,1fr)_auto] items-start gap-6 px-5 py-4 max-[760px]:gap-3.5 max-[760px]:px-4 max-[760px]:py-3.5 [&+&]:border-t [&+&]:border-border", unsaved && "shadow-[inset_3px_0_0_var(--primary)]")}
    >
      <div className="min-w-0">
        <a href={href} className="font-mono text-sm font-medium underline decoration-muted-foreground/50 underline-offset-4 wrap-anywhere hover:text-primary hover:decoration-primary">
          {name}
        </a>
        {text && <p className="mt-0.5 line-clamp-2 max-w-[80ch] text-[13.5px] text-muted-foreground">{text}</p>}
        {notes.map((n) => (
          <p key={n.text} className={cn("mt-1.5 text-[13px] wrap-anywhere", n.warn ? "text-warn" : "text-muted-foreground")}>
            <span className="pr-2">{n.text}</span>
            {n.fix && (
              <Button variant="link" size="sm" className="h-auto p-0 text-[13px]" disabled={n.fix.done} onClick={n.fix.run}>
                {n.fix.done ? WORDS.details.added : n.fix.label}
              </Button>
            )}
          </p>
        ))}
      </div>
      {onSwitch && (
        <div className="flex items-center gap-2.5 pt-0.5">
          {unsaved && <span className="text-xs text-primary max-[440px]:sr-only">{WORDS.category.unsaved}</span>}
          <OnOff label={name} on={on ?? false} onSwitch={onSwitch} />
        </div>
      )}
    </li>
  )
}
