// Updates: skills behind their tested version, and hashstack itself, whose
// version is asked for only on a press (D22). Which rows have an update and
// what updating does are the CLI's; each button previews its action first.
import { useState } from "react"
import { Button } from "@/components/ui/button"
import { Block, List, Page, Problem, Row } from "@/components/page"
import { api, short } from "@/lib/hashstack"
import { usePanel, useRead, type Ask, type Body } from "@/lib/panel"
import type { ListedRow, State, UpdateCheck } from "../../../src/contract.ts"
import { WORDS } from "../../../src/words.ts"

const W = WORDS.updates

/** Who brought a skill: its category's or connected app's title, else the owner's label. */
function from(s: State, owner: ListedRow["owner"]): string {
  if (owner.kind === "category") return s.stack.categories.find((c) => c.id === owner.category)?.title ?? WORDS.owner.category
  if (owner.kind === "connector") return s.connectors.find((c) => c.name === owner.connector)?.title ?? WORDS.owner.connector
  return WORDS.owner[owner.kind]
}

function Hashstack({ run }: { run: (body: Body, ask: Ask) => Promise<number | null> }) {
  const { running } = usePanel()
  const [check, setCheck] = useState<UpdateCheck | null>(null)
  const [asking, setAsking] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function ask() {
    setAsking(true)
    setError(null)
    try {
      setCheck((await (await api("/api/update-check")).json()) as UpdateCheck)
    } catch (e) {
      setCheck(null)
      setError((e as Error).message)
    }
    setAsking(false)
  }
  async function update() {
    // The version it had is gone once it updated: what is newest has to be asked again.
    if ((await run({ action: "hashstack-update" }, { ok: W.update })) === 0) setCheck(null)
  }

  const version = (v: string) => (check?.install === "clone" ? short(v) : v)
  const why = error ?? (check && check.latest === null ? check.why : null)
  return (
    <List id="hashstack-version">
      <Row
        name={W.self}
        sub={
          <span id="update-state" role="status">
            {asking ? (
              W.asking
            ) : why ? (
              `${WORDS.home.couldntCheck}: ${why}`
            ) : check?.newer ? (
              <>
                {check.install === "clone" ? W.newer : W.newerPackage} {W.have} <code>{version(check.have)}</code>, {W.latest} <code>{version(check.latest!)}</code>
              </>
            ) : check ? (
              W.current
            ) : (
              W.unchecked
            )}
          </span>
        }
        action={
          check?.newer && check.install === "clone" ? (
            <Button id="hashstack-update" variant="outline" size="sm" disabled={running} onClick={update}>
              {W.update}
            </Button>
          ) : (
            <Button id="check-updates" variant="outline" size="sm" disabled={asking} onClick={ask}>
              {W.check}
            </Button>
          )
        }
      />
    </List>
  )
}

export function UpdatesPage({ s }: { s: State }) {
  const { act, running } = usePanel()
  // Global skills only: Update all leaves a project's copy at the commit it was tried at (B08-5).
  const { data, error } = useRead<{ skills: ListedRow[] }>("/api/skills?scope=global")
  const [refused, setRefused] = useState<string | null>(null)
  const run = (body: Body, ask: Ask) => {
    setRefused(null)
    return act(body, { ...ask, failed: setRefused })
  }
  const rows = data?.skills.filter((r) => r.updateAvailable)
  return (
    <Page route="updates" title={WORDS.page.updates} lede={W.lede}>
      {refused && <Problem text={refused} />}
      <Hashstack run={run} />
      <Block
        id="updates-skills"
        title={W.skills}
        action={
          rows && rows.length > 1 ? (
            <Button size="sm" id="skill-update-all" disabled={running} onClick={() => run({ action: "skill-update-all" }, { ok: W.updateAll })}>
              {W.updateAll}
            </Button>
          ) : undefined
        }
      >
        {error ? (
          <Problem text={`${WORDS.home.couldntCheck}: ${error}`} />
        ) : (
          <List id="updates-list">
            {rows?.map((r) => (
              <Row
                key={r.id}
                data-skill={r.name}
                name={
                  <a href={`#updates/${r.id}`} className="font-mono text-[13.5px] underline-offset-3 hover:underline">
                    {r.name}
                  </a>
                }
                sub={
                  <>
                    {from(s, r.owner)}. {W.have} <code>{short(r.updateAvailable!.have)}</code>, {W.tested} <code>{short(r.updateAvailable!.pin)}</code>
                  </>
                }
                action={
                  <Button variant="outline" size="sm" disabled={running} onClick={() => run({ action: "skill-update", id: r.id }, { ok: W.update })}>
                    {W.update}
                  </Button>
                }
              />
            ))}
            {!rows?.length && <Row name={<span className="font-normal text-muted-foreground">{rows ? W.none : W.reading}</span>} />}
          </List>
        )}
      </Block>
    </Page>
  )
}
