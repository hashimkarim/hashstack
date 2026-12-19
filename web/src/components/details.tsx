// Any skill's details, installed, disabled or only offered: what the CLI says
// about it (`skills show --json`), what can be done with it, and its whole
// SKILL.md as plain text. It opens over a page by the route `#<page>/<id or ref>`.
import { useEffect, useState, type ReactNode } from "react"
import { CircleAlert } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { Skeleton } from "@/components/ui/skeleton"
import { api } from "@/lib/hashstack"
import { usePanel, useStatus } from "@/lib/panel"
import { unsaved, useUnsaved } from "@/lib/unsaved"
import type { ActionId, SkillDescription, SkillShown, SkillSwitch } from "../../../src/contract.ts"
import { WORDS } from "../../../src/words.ts"

const W = WORDS.details
/** The actions that ask and run at once, in button order; Enable and Disable go to Unsaved changes instead. */
const IMMEDIATE: [ActionId, string][] = [
  ["skill-update", W.update],
  ["stack-manage", W.manage],
  ["skill-remove", W.remove],
]

/** What the CLI says about a skill, read again whenever the status is (an action ran). */
function useSkill(skill: string) {
  const { status } = useStatus()
  const [shown, setShown] = useState<SkillShown | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    let stale = false
    // A ref always has a colon; a row id never does.
    api(`/api/skill?${skill.includes(":") ? "ref" : "id"}=${encodeURIComponent(skill)}`)
      .then((r) => r.json())
      .then((s: SkillShown) => !stale && (setShown(s), setError(null)))
      .catch((e: Error) => !stale && (setShown(null), setError(e.message === "no such skill" ? W.gone : e.message)))
    return () => {
      stale = true
    }
  }, [skill, status])
  return { shown, error }
}

function Facts({ d }: { d: SkillDescription }) {
  const loaded = d.state === "enabled" || d.state === "reenabled"
  const facts: [string, ReactNode][] = [
    [W.status, d.state === "notInstalled" ? WORDS.card.notInstalled : WORDS.state[d.state]],
    [W.source, d.testedVersion?.repo],
    [W.licence, d.licence],
    [W.testedVersion, d.testedVersion && WORDS.figure.testedVersion(d.testedVersion.commit, d.testedVersion.checked)],
    [W.tokens, d.tokens && `${WORDS.figure.tokens(d.tokens.value, d.tokens.exact)}${loaded ? "" : `, ${W.onceEnabled}`}`],
    [W.readers, d.readers.map((r) => (r.confidence === "unconfirmed" ? `${r.label} (${W.notConfirmed})` : r.label)).join(", ")],
  ]
  return (
    <dl id="skill-facts" className="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-5 gap-y-2 text-[13.5px] max-[440px]:grid-cols-1 max-[440px]:gap-y-0">
      {facts.map(
        ([label, value]) =>
          value && (
            <div key={label} className="contents">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="wrap-anywhere max-[440px]:mb-2">{value}</dd>
            </div>
          ),
      )}
    </dl>
  )
}

function Actions({ d, close }: { d: SkillDescription; close: () => void }) {
  const { act, running } = usePanel()
  const pending = useUnsaved()
  const [error, setError] = useState<string | null>(null)
  // JSON text compares them: the store holds the CLI's own objects.
  const isPending = (s: SkillSwitch) => pending.some((x) => JSON.stringify(x) === JSON.stringify(s))
  const added = d.toggle.every(isPending)
  return (
    <>
      <div id="skill-actions" className="flex flex-wrap gap-2">
        {d.toggle.length > 0 && (
          <Button id="skill-toggle" variant="outline" disabled={added} onClick={() => d.toggle.forEach(unsaved.add)}>
            {added ? W.added : d.toggle[0].on ? WORDS.verb.enable : WORDS.verb.disable}
          </Button>
        )}
        {IMMEDIATE.filter(([action]) => d.actions.includes(action)).map(([action, label]) => (
          <Button
            key={action}
            id={action}
            variant="ghost"
            disabled={running}
            // The details close once it is confirmed, so the action's output shows.
            onClick={() => (setError(null), act({ action, id: d.id }, { ok: label, failed: setError, confirmed: close }))}
          >
            {label}
          </Button>
        ))}
      </div>
      {error && <Problem text={error} />}
    </>
  )
}

const Problem = ({ text }: { text: string }) => (
  <p role="alert" className="flex gap-1.5 text-destructive">
    <CircleAlert className="mt-0.5 size-4 shrink-0" />
    {text}
  </p>
)

/** The details of `skill` (a row id or a ref), or nothing when it is undefined. */
export function SkillDetails({ skill, close }: { skill: string | undefined; close: () => void }) {
  return (
    <Dialog open={skill !== undefined} onOpenChange={(open) => !open && close()}>
      {skill !== undefined && <Details key={skill} skill={skill} close={close} />}
    </Dialog>
  )
}

function Details({ skill, close }: { skill: string; close: () => void }) {
  const { shown, error } = useSkill(skill)
  const d = shown?.description
  const text = shown?.text
  return (
    <DialogContent
      id="skill-details"
      showCloseButton={false}
      className="flex max-h-[88svh] flex-col gap-0 overflow-hidden p-0 text-[14.5px] leading-[1.55] sm:max-w-[860px]"
      {...(d?.own ? {} : { "aria-describedby": undefined })}
    >
      {/* One scroll for the facts and the text; focusable, so the keyboard scrolls it. */}
      <div tabIndex={0} className="min-h-0 flex-1 overflow-y-auto outline-none">
        <div className="flex flex-col gap-4 px-5 pt-[18px] pb-6">
          <div className="flex flex-col gap-1.5">
            <DialogTitle className={d ? "font-mono text-base leading-normal font-semibold wrap-anywhere" : "text-base leading-normal"}>{d?.name ?? (error ? W.unreadable : W.reading)}</DialogTitle>
            {d?.own && (
              <DialogDescription id="skill-own" className="text-[13.5px] wrap-anywhere">
                {d.own}
              </DialogDescription>
            )}
            {d?.summary && (
              <p id="skill-summary" className="text-[13.5px]">
                <span className="text-muted-foreground">{W.summary}: </span>
                {d.summary}
              </p>
            )}
          </div>
          {error && <Problem text={error} />}
          {!shown && !error && <Skeleton className="h-40" />}
          {d && (
            <>
              <Facts d={d} />
              {d.toggle.length > 0 && d.state !== "notInstalled" && <p className="text-[13px] text-muted-foreground">{W.disabledNote}</p>}
              <Actions d={d} close={close} />
            </>
          )}
        </div>
        {text && (
          <section aria-labelledby="skill-text-title">
            <h3 id="skill-text-title" className="px-5 pb-2 text-[13px] font-medium text-muted-foreground">
              {"unavailable" in text ? "SKILL.md" : WORDS.skillText[text.from]}
            </h3>
            {"unavailable" in text ? (
              <p id="skill-unavailable" className="border-t border-border bg-background px-5 py-4 text-[13.5px]">
                {text.unavailable}
              </p>
            ) : (
              // Plain text only: SKILL.md is never rendered as HTML or markdown.
              <pre id="skill-text" className="border-t border-border bg-background px-5 py-4 font-mono text-[12.5px] leading-[1.6] whitespace-pre-wrap wrap-anywhere">
                {text.text}
              </pre>
            )}
            {"truncated" in text && text.truncated && <p className="bg-background px-5 pb-4 text-[13px] text-warn">{WORDS.figure.truncated(text.bytes)}</p>}
          </section>
        )}
      </div>
      <div className="flex justify-end border-t border-border px-5 py-3">
        <Button id="skill-close" variant="ghost" className="-mr-2.5" onClick={close}>
          {W.close}
        </Button>
      </div>
    </DialogContent>
  )
}
