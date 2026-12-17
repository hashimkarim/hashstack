import { useEffect, useRef, useState } from "react"
import { CircleAlert, CircleCheck, CircleX, LoaderCircle, X } from "lucide-react"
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
import { Button } from "@/components/ui/button"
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

/** The previews' steps, numbered in the order they run, then what the CLI warned or noted. */
function StepList({ previews, empty }: { previews: Steps[]; empty?: string }) {
  const steps = previews.flatMap((p) => p.steps)
  const notes = [
    ...previews.flatMap((p) => [...p.warnings, ...p.notices]),
    ...previews.flatMap((p) => p.kept.map((k) => `Kept ${k.kept}, not ${k.dropped}: ${k.why}`)),
  ]
  return (
    <>
      {steps.length === 0 && empty && <p>{empty}</p>}
      {steps.length > 0 && (
        <ol id="steps" className="list-decimal pl-5 text-left">
          {steps.map((x, i) => (
            <li key={i} data-kind={x.kind} className={cn("break-words", x.destructive && "text-destructive")}>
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
                {pending?.steps && <StepList previews={pending.steps} empty={pending.empty} />}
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

/** The streamed output of the running (or last) action. Not modal: the page stays usable behind it. */
export function ActivitySheet() {
  const { activity, closeActivity } = usePanel()
  const log = useRef<HTMLPreElement>(null)
  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight
  }, [activity?.log])
  if (!activity) return null
  const Icon = activity.status === "running" ? LoaderCircle : activity.status === "ok" ? CircleCheck : CircleX
  return (
    <section
      id="activity"
      aria-live="polite"
      aria-labelledby="activity-title"
      className="fixed inset-x-3 bottom-3 z-40 flex max-h-[45svh] flex-col overflow-hidden rounded-xl border border-border bg-popover text-popover-foreground shadow-xl ring-1 ring-foreground/5 animate-in fade-in slide-in-from-bottom-2 sm:left-auto sm:w-[34rem]"
    >
      <div className="flex items-center gap-2 border-b border-border px-4 py-2.5">
        <Icon
          className={cn(
            "size-4 shrink-0",
            activity.status === "running" && "animate-spin text-muted-foreground",
            activity.status === "ok" && "text-ok",
            activity.status === "failed" && "text-destructive",
          )}
        />
        <h2 id="activity-title" className="text-sm font-medium">
          {activity.title}
        </h2>
        <code id="activity-command" className="min-w-0 flex-1 truncate font-mono text-xs text-muted-foreground">
          {activity.command}
        </code>
        <Button id="activity-close" variant="ghost" size="icon-sm" aria-label="Close" onClick={closeActivity}>
          <X />
        </Button>
      </div>
      <pre id="activity-log" ref={log} className="min-h-24 flex-1 overflow-auto px-4 py-3 font-mono text-xs leading-relaxed whitespace-pre-wrap text-muted-foreground">
        {activity.log}
      </pre>
    </section>
  )
}
