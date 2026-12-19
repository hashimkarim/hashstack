// A short form in a dialog. Continue previews: the steps are then asked
// over it (components/confirm-steps.tsx), so a refusal shows beside what was
// filled in, and cancelling the steps leaves the form as it was.
import type { ReactNode } from "react"
import { Problem } from "@/components/page"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import { WORDS } from "../../../src/words.ts"

export function FormDialog(props: { id: string; title: string; note?: string; ready: boolean; error: string | null; onSubmit: () => void; onClose: () => void; children: ReactNode }) {
  const { id, title, note, ready, error, onSubmit, onClose, children } = props
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent id={id} aria-describedby={undefined} showCloseButton={false} className="max-h-[88svh] overflow-hidden p-0 text-[14.5px] leading-[1.55] max-[440px]:max-w-[calc(100%-1.5rem)] sm:max-w-[460px]">
        <form
          className="flex max-h-[88svh] min-h-0 flex-col"
          onSubmit={(e) => {
            e.preventDefault()
            if (ready) onSubmit()
          }}
        >
          <DialogTitle className="border-b border-border px-5 py-4 text-base leading-normal font-semibold">{title}</DialogTitle>
          <div className="flex min-h-0 flex-col gap-4 overflow-y-auto px-5 py-4">
            {note && <p className="text-[13.5px] text-muted-foreground">{note}</p>}
            {children}
            {error && <Problem text={error} />}
          </div>
          <div className="flex justify-end gap-2 border-t border-border px-5 py-3">
            <Button type="button" variant="ghost" onClick={onClose}>
              {WORDS.ui.cancel}
            </Button>
            <Button id={`${id}-ok`} type="submit" disabled={!ready}>
              {WORDS.ui.continue}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/** A labelled control; `note` sits under it. */
export const Field = ({ id, label, note, children }: { id: string; label: string; note?: string; children: ReactNode }) => (
  <div className="flex flex-col gap-1.5">
    <label htmlFor={id} className="text-[13px] font-medium">
      {label}
    </label>
    {children}
    {note && (
      <p id={`${id}-note`} className="text-[13px] text-muted-foreground">
        {note}
      </p>
    )}
  </div>
)
