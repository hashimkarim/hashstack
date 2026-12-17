// The one confirm: any action's or batch's Steps, numbered in run order, with
// what the CLI warned, kept or left out, and destructive steps marked. Every
// immediate action asks through ConfirmDialog; the Unsaved-changes drawer (W3)
// shows ConfirmSteps for its batch.
import { useEffect, useState } from "react"
import { CircleAlert } from "lucide-react"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Input } from "@/components/ui/input"
import { usePanel } from "@/lib/panel"
import { cn } from "@/lib/utils"
import type { Steps } from "../../../src/contract.ts"

/** Wraps at spaces only, so a hyphenated skill name never splits; a long path or repo@commit breaks after a slash rather than overflow. */
function Wrapped({ text }: { text: string }) {
  return text.split(/(\s+)/).map((w, i) =>
    !w.trim() ? (
      w
    ) : w.length > 40 ? (
      <span key={i} className="wrap-anywhere">
        {w.split(/(?<=\/)/).map((part, j) => (
          <span key={j} className={cn(part.length <= 40 && "whitespace-nowrap")}>
            {j > 0 && <wbr />}
            {part}
          </span>
        ))}
      </span>
    ) : (
      <span key={i} className="whitespace-nowrap">
        {w}
      </span>
    ),
  )
}

/** The previews' steps, numbered in the order they run, then what the CLI warned, noted, kept and left out. */
export function ConfirmSteps({ previews, empty }: { previews: Steps[]; empty?: string }) {
  const steps = previews.flatMap((p) => p.steps)
  const notes = [
    ...previews.flatMap((p) => [...p.warnings, ...p.notices]),
    ...previews.flatMap((p) => p.kept.map((k) => `Kept ${k.kept}, not ${k.dropped}: ${k.why}`)),
  ]
  const excluded = [...new Set(previews.flatMap((p) => p.excluded))]
  return (
    <>
      {steps.length === 0 && empty && <p>{empty}</p>}
      {steps.length > 0 && (
        <ol id="steps" className="list-decimal pl-5 text-left">
          {steps.map((x, i) => (
            <li key={i} data-kind={x.kind} data-destructive={x.destructive || undefined} className={cn("break-words", x.destructive && "text-destructive")}>
              <Wrapped text={x.text} />
            </li>
          ))}
        </ol>
      )}
      {[...new Set(notes)].map((w) => (
        <p key={w} className="flex gap-1.5 text-left text-warn">
          <CircleAlert className="mt-0.5 size-3.5 shrink-0" />
          {w}
        </p>
      ))}
      {excluded.length > 0 && (
        <ul id="steps-excluded" className="flex flex-col gap-1 text-left">
          {excluded.map((x) => (
            <li key={x}>{x}</li>
          ))}
        </ul>
      )}
    </>
  )
}

/** Every action asks first, listing its preview's steps. Resolves the panel's pending confirm. */
export function ConfirmDialog() {
  const { pending, settle } = usePanel()
  const [name, setName] = useState("")
  useEffect(() => setName(""), [pending])
  const ok = () => settle(pending?.input ? name.trim() : "")
  return (
    <AlertDialog open={Boolean(pending)} onOpenChange={(o) => !o && settle(null)}>
      <AlertDialogContent id="confirm" className="sm:max-w-md">
        <form
          className="contents"
          onSubmit={(e) => {
            e.preventDefault()
            ok()
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle id="confirm-title">{pending?.title}</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div id="confirm-body" className="flex flex-col gap-2 text-sm text-muted-foreground [&_pre]:font-mono [&_code]:font-mono">
                {typeof pending?.body === "string" ? <p>{pending.body}</p> : pending?.body}
                {pending?.steps && <ConfirmSteps previews={pending.steps} empty={pending.empty} />}
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          {pending?.input && (
            <Input
              autoFocus
              aria-label={pending.input.label}
              placeholder={pending.input.placeholder}
              autoComplete="off"
              spellCheck={false}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          )}
          <AlertDialogFooter>
            <AlertDialogCancel type="button">Cancel</AlertDialogCancel>
            <AlertDialogAction
              id="confirm-ok"
              type="submit"
              variant={pending?.destructive ? "destructive" : "default"}
              onClick={(e) => {
                e.preventDefault()
                ok()
              }}
            >
              {pending?.ok}
            </AlertDialogAction>
          </AlertDialogFooter>
        </form>
      </AlertDialogContent>
    </AlertDialog>
  )
}

