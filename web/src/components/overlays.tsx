import { useEffect, useRef, useState } from "react"
import { CircleCheck, CircleX, LoaderCircle, X } from "lucide-react"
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

/** Every action asks first. Resolves the panel's pending confirm. */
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
