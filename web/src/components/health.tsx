// Health check: everything `health --json` looked at besides what needs you,
// as a read-only list. Home has the items with a fix.
import { CircleAlert, CircleCheck, CircleHelp, CircleMinus } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Block, List, Page, Problem, Row } from "@/components/page"
import { useHealth, useStatus } from "@/lib/panel"
import { cn } from "@/lib/utils"
import type { Health, NeedResult } from "../../../src/contract.ts"
import { WORDS } from "../../../src/words.ts"

const W = WORDS.health

const MARKS = { ok: [CircleCheck, "text-ok"], warn: [CircleAlert, "text-warn"], absent: [CircleMinus, "text-muted-foreground"], ask: [CircleHelp, "text-muted-foreground"] } as const
/** The row's words say the same, so the mark is named only where they don't. */
const Mark = ({ state, label }: { state: keyof typeof MARKS; label?: string }) => {
  const [Icon, colour] = MARKS[state]
  return <Icon className={cn("size-[18px] shrink-0", colour)} {...(label ? { role: "img", "aria-label": label } : { "aria-hidden": true })} />
}

/** A missing program is a warning only when health says it needs you: something you turned on needs it. */
const markOf = (n: NeedResult, health: Health) =>
  n.state === "met" ? "ok" : n.state === "cantCheck" ? "ask" : health.attention.some((a) => a.key === `needMissing:${n.source}:${n.label}`) ? "warn" : "absent"

export function HealthPage() {
  const { reload } = useStatus()
  const { health, checking, error } = useHealth()
  return (
    <Page
      route="health"
      title={WORDS.page.health}
      lede={
        <>
          {W.lede}{" "}
          <a href="#home" className="text-primary underline-offset-3 hover:underline">
            {WORDS.page.home}
          </a>
          .
        </>
      }
      action={
        <Button id="check-health" variant="outline" disabled={checking} onClick={() => reload()}>
          {checking ? WORDS.home.checking : W.again}
        </Button>
      }
    >
      {error && <Problem text={`${WORDS.home.couldntCheck}: ${error}`} />}
      {!health && !error && <p className="text-muted-foreground">{WORDS.home.checking}</p>}
      {health && (
        <>
          <Block id="checks" title={W.checks}>
            <List id="checks-list">
              {health.checks.map((c) => (
                <Row key={c.label} lead={<Mark state={c.ok ? "ok" : "warn"} label={c.ok ? W.ok : W.notOk} />} name={c.label} sub={c.detail} />
              ))}
            </List>
          </Block>
          <Block id="needs" title={W.needs}>
            <p className="-mt-1.5 mb-2.5 text-[13px] text-muted-foreground">{W.needsNote}</p>
            <List id="needs-list">
              {health.needs.map((n) => (
                <Row
                  key={`${n.source}:${n.label}`}
                  data-state={n.state}
                  data-mark={markOf(n, health)}
                  lead={<Mark state={markOf(n, health)} />}
                  name={
                    <>
                      {n.label}
                      {/* Found but too old: `why` says so, and "isn't installed" would contradict it. */}
                      {!(n.state === "notFound" && n.found) && <span className="font-normal text-muted-foreground">, {WORDS.need[n.state]}</span>}
                    </>
                  }
                  sub={
                    <>
                      {W.for} {n.source}
                      {n.why && n.why !== WORDS.need[n.state] && <>. {n.why}</>}
                    </>
                  }
                />
              ))}
            </List>
          </Block>
        </>
      )}
    </Page>
  )
}
