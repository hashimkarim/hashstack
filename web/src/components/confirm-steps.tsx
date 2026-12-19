// The one confirm: any action's or batch's Steps, numbered in run order, with
// what the CLI warned, kept or left out, and destructive steps marked. Every
// immediate action asks through ConfirmDialog, and so does the Unsaved-changes
// drawer's Apply (components/drawer.tsx) for its batch.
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
import { WORDS } from "../../../src/words.ts"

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

/** What the CLI leaves alone, the previews' steps, numbered in the order they run, then what it warned, noted and kept. */
export function ConfirmSteps({ previews, empty }: { previews: Steps[]; empty?: string }) {
  const steps = previews.flatMap((p) => p.steps)
  const notes = [
    ...previews.flatMap((p) => [...p.warnings, ...p.notices]),
    ...previews.flatMap((p) => p.kept.map((k) => `${WORDS.conflict.samePlace}: ${WORDS.batch.kept(k.kept, k.dropped, k.why)}`)),
  ]
  const excluded = [...new Set(previews.flatMap((p) => p.excluded))]
  return (
    <>
      {/* Above the steps, so a long list of them can't push it out of sight. */}
      {excluded.length > 0 && (
        <ul id="steps-excluded" className="flex flex-col gap-1 text-left text-foreground wrap-anywhere">
          {excluded.map((x) => (
            <li key={x}>{x}</li>
          ))}
        </ul>
      )}
      {steps.length === 0 && empty && <p>{empty}</p>}
      {steps.length > 0 && (
        <ol id="steps" className="text-left text-foreground">
          {steps.map((x, i) => (
            <li
              key={i}
              data-kind={x.kind}
              data-destructive={x.destructive || undefined}
              className={cn("grid grid-cols-[24px_minmax(0,1fr)] items-start gap-3 py-3 [&+&]:border-t [&+&]:border-border", x.destructive && "text-destructive")}
            >
              <span aria-hidden="true" className={cn("grid size-6 place-items-center rounded-full border border-input text-xs tabular-nums", x.destructive && "border-destructive/60")}>
                {i + 1}
              </span>
              <span className="min-w-0 pt-0.5 break-words">
                <Wrapped text={x.text} />
              </span>
            </li>
          ))}
        </ol>
      )}
      {[...new Set(notes)].map((w) => (
        <p key={w} className="grid grid-cols-[24px_minmax(0,1fr)] gap-3 pt-1 text-left text-warn">
          <CircleAlert className="mt-0.5 size-4 justify-self-center" />
          <span className="min-w-0">
            <Wrapped text={w} />
          </span>
        </p>
      ))}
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
      <AlertDialogContent id="confirm" className="data-[size=default]:max-w-[calc(100%-1.5rem)] data-[size=default]:sm:max-w-[560px]">
        <form
          className="contents"
          onSubmit={(e) => {
            e.preventDefault()
            ok()
          }}
        >
          <AlertDialogHeader className="place-items-stretch text-left">
            <AlertDialogTitle id="confirm-title">{pending?.title}</AlertDialogTitle>
            <AlertDialogDescription asChild>
              {/* The last line fades while there is more to scroll to; at the end only the padding does. */}
              <div id="confirm-body" className="flex max-h-[65svh] flex-col gap-2 overflow-y-auto mask-b-from-[calc(100%-1.25rem)] pb-5 text-sm text-muted-foreground [&_pre]:font-mono [&_code]:font-mono">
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

