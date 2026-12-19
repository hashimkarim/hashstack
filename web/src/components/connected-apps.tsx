// Connected apps: each app's question, what it brings and one On/Off switch,
// from `status`. The switch goes to Unsaved changes. An app's skills have no
// switch of their own here: they come and go with it.
import { Need, useListings } from "@/components/category"
import { Page, Problem } from "@/components/page"
import { OnOff, SkillRow, type Note } from "@/components/skill-row"
import { useHealth } from "@/lib/panel"
import { unsaved, useUnsaved } from "@/lib/unsaved"
import { cn } from "@/lib/utils"
import type { CardSkill, Connector, Intent, NeedResult, State } from "../../../src/contract.ts"
import { WORDS } from "../../../src/words.ts"

const W = WORDS.apps

/** Its cost, and while the app is on, where a skill stands when it isn't simply enabled. */
function notesOf(skill: CardSkill, on: boolean): Note[] {
  return [
    ...(skill.tokens ? [{ text: WORDS.figure.tokens(skill.tokens.value, skill.tokens.exact) }] : []),
    ...(on && skill.state !== "enabled" ? [{ text: skill.state === "disabled" ? WORDS.row.disabledByHand : WORDS.card[skill.state] }] : []),
    ...(skill.installedTwice.length ? [{ text: WORDS.row.installedTwice, warn: true }] : []),
    ...(skill.updateAvailable ? [{ text: WORDS.row.updateAvailable }] : []),
  ]
}

/** Whether an app is on once the unsaved changes are read over it. */
export const appOn = (app: Connector, intents: readonly Intent[]) => intents.flatMap((i) => (i.kind === "connector" && i.id === app.name ? [i.on] : [])).at(-1) ?? app.on

/** An app's one switch, here and in Setup; switching it back leaves nothing unsaved. */
export function useAppSwitch(app: Connector) {
  const intents = useUnsaved()
  const turn = (on: boolean) => {
    const rest = intents.filter((i) => !(i.kind === "connector" && i.id === app.name))
    unsaved.set(on === app.on ? rest : [...rest, { kind: "connector", id: app.name, on }])
  }
  return { on: appOn(app, intents), turn }
}

function App({ app, needs, reading }: { app: Connector; needs: NeedResult[] | undefined; reading: boolean }) {
  const { on, turn } = useAppSwitch(app)
  const added = on !== app.on
  const { source } = app
  return (
    <section
      data-app={app.name}
      aria-labelledby={`app-${app.name}-title`}
      className={cn("rounded-lg border border-border bg-card [&+&]:mt-4", added && "shadow-[inset_3px_0_0_var(--primary)]")}
    >
      <header className="flex items-start justify-between gap-6 px-5 pt-4 max-[760px]:gap-3.5 max-[760px]:px-4">
        <div className="min-w-0">
          <h2 id={`app-${app.name}-title`} className="text-[15px] font-semibold">
            {app.title}
          </h2>
          <p className="mt-0.5 text-[13px] text-muted-foreground">{app.question}</p>
        </div>
        <div className="flex items-center gap-2.5 pt-0.5">
          {added && <span className="text-xs text-primary max-[440px]:sr-only">{WORDS.category.unsaved}</span>}
          <OnOff label={app.title} on={on} onSwitch={turn} />
        </div>
      </header>
      <div className="flex flex-col gap-1.5 px-5 pt-2.5 pb-4 max-[760px]:px-4">
        <p className="max-w-[80ch] text-[13.5px] text-muted-foreground">{app.description}</p>
        {source.kind === "manual" && (
          <>
            <p className="max-w-[80ch] text-[13.5px]">{W.byHand}</p>
            <p className="max-w-[80ch] text-[13.5px] text-muted-foreground wrap-anywhere">
              {source.note}{" "}
              <a href={source.url} target="_blank" rel="noreferrer" className="whitespace-nowrap text-primary underline-offset-3 hover:underline">
                {WORDS.category.howTo}
              </a>
            </p>
          </>
        )}
        {source.requires.map((r) => (
          <Need key={r.label} of={r} needs={needs} />
        ))}
        {reading && (
          <p role="status" className="text-[13px] text-muted-foreground">
            {WORDS.category.reading}
          </p>
        )}
        {source.listing === "notCached" && !reading && <p className="text-[13px] text-warn">{WORDS.category.unread}</p>}
      </div>
      {source.kind === "skills-cli" && (
        <ul className="border-t border-border">
          {source.skills.map((x) => (
            <SkillRow key={x.ref} name={x.name} href={`#connectors/${x.id ?? x.ref}`} text={x.summary ?? x.description} notes={notesOf(x, app.on)} />
          ))}
        </ul>
      )}
    </section>
  )
}

export function ConnectedAppsPage({ s }: { s: State }) {
  const { health, error } = useHealth()
  const reading = useListings(s.connectors.map((c) => c.source))
  return (
    <Page route="connectors" title={WORDS.page.connectors} lede={W.lede}>
      {error && <Problem text={`${WORDS.home.couldntCheck}: ${error}`} />}
      {s.connectors.map((app) => (
        <App key={app.name} app={app} needs={health?.needs} reading={reading.includes(app.source.id)} />
      ))}
    </Page>
  )
}
