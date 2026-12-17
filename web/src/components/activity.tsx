// The streamed output of the action that is running, or ran last.
import { useEffect, useRef } from "react"
import { CircleCheck, CircleX, LoaderCircle, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { usePanel } from "@/lib/panel"
import { cn } from "@/lib/utils"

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
