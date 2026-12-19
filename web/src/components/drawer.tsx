// The Unsaved-changes drawer: the intents the pages collected, each with the
// CLI's own label (D40) and a Cancel, then "Apply changes", which shows the
// batch's numbered steps and runs it as one `changes-apply` action. It
// composes no prose: the labels come from a `changes-apply` preview, made
// when the drawer opens and again after each Cancel.
import { useEffect, useState } from "react"
import { CircleAlert } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet"
import { cancel } from "@/lib/category"
import { previewAction } from "@/lib/hashstack"
import { usePanel, type Ask, type Body } from "@/lib/panel"
import { unsaved, useUnsaved } from "@/lib/unsaved"
import type { Intent, Steps } from "../../../src/contract.ts"
import { WORDS } from "../../../src/words.ts"

/** One preview and the intents it was made for: labels are looked up by intent, so a newer list reads the older answer until its own arrives. */
type Previewed = { of: readonly Intent[]; steps?: Steps; error?: string }

/** Applies every unsaved change after one confirm, as one `changes-apply`, then runs `then`; what was sent leaves the store once all of it worked. */
export function useApplyChanges(): (ask: Partial<Ask>, then?: Body[]) => Promise<number | null> {
  const intents = useUnsaved()
  const { act } = usePanel()
  return async (ask, then = []) => {
    const exit = await act([{ action: "changes-apply", intents: [...intents] }, ...then], { ok: WORDS.ui.applyChanges, empty: WORDS.ui.choicesOnly, ...ask })
    if (exit === 0) unsaved.drop(intents)
    return exit
  }
}

export function UnsavedDrawer({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const intents = useUnsaved()
  const { running, state: status } = usePanel()
  const applyChanges = useApplyChanges()
  const [previewed, setPreviewed] = useState<Previewed | null>(null)

  useEffect(() => {
    if (!open) return
    if (intents.length === 0) return onOpenChange(false)
    if (running) return // the server previews nothing while an action writes; this runs again when it's done
    let live = true
    previewAction({ action: "changes-apply", intents }).then(
      (steps) => live && setPreviewed({ of: intents, steps }),
      (err: Error) => live && setPreviewed({ of: intents, error: err.message }),
    )
    return () => {
      live = false
    }
  }, [open, intents, running, onOpenChange])

  const current = previewed?.of === intents
  const label = (intent: Intent) => {
    // A refused batch has no labels; the ids its error names tell which change to cancel.
    if (current && previewed.error && !previewed.steps) return "ref" in intent ? intent.ref : "id" in intent ? intent.id : "source" in intent ? intent.source : intent.category
    const i = previewed?.of.indexOf(intent) ?? -1
    return i >= 0 ? previewed?.steps?.intents?.[i]?.label : undefined
  }
  const apply = () => applyChanges({ failed: (error) => setPreviewed((p) => p && { ...p, error }), confirmed: () => onOpenChange(false) })

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent id="drawer" className="gap-0 data-[side=right]:w-[380px] max-[440px]:data-[side=right]:w-full data-[side=right]:sm:max-w-[380px]">
        <SheetHeader className="border-b border-border px-[18px] py-4">
          <SheetTitle className="text-base font-semibold">{WORDS.ui.unsavedChanges}</SheetTitle>
        </SheetHeader>
        <div className="flex-1 overflow-auto px-[18px] py-2">
          <SheetDescription className="py-2">{WORDS.ui.nothingWritten}</SheetDescription>
          {current && previewed.error && (
            <p id="drawer-error" role="alert" className="my-2 flex gap-1.5 whitespace-pre-line text-destructive">
              <CircleAlert className="mt-0.5 size-3.5 shrink-0" />
              {previewed.error}
            </p>
          )}
          <ul id="drawer-changes">
            {intents.map((intent, i) => (
              <li key={i} className="flex items-center gap-2.5 py-3.5 [&+&]:border-t [&+&]:border-border">
                <span className="min-w-0 flex-1 text-[13.5px] break-words">{label(intent)}</span>
                <Button variant="ghost" size="sm" className="-mr-2.5 text-muted-foreground" disabled={running} onClick={() => status && cancel(status, intent, intents)}>
                  {WORDS.ui.cancel}
                </Button>
              </li>
            ))}
          </ul>
        </div>
        <div className="flex justify-end gap-2 border-t border-border px-[18px] py-3.5">
          <Button variant="ghost" className="text-muted-foreground" disabled={running} onClick={unsaved.clear}>
            {WORDS.ui.cancelAll}
          </Button>
          <Button id="drawer-apply" disabled={!current || !previewed.steps || running} onClick={apply}>
            {WORDS.ui.applyChanges}
          </Button>
        </div>
      </SheetContent>
    </Sheet>
  )
}
