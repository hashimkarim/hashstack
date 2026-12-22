// Profiles and backups: each saved profile with what it holds (`profile show
// --json`), custom folders (components/folders.tsx), the rule-file backups
// (`backup list --json`), and the project folders with Try (components/projects.tsx). Every button previews its action
// first; what a switch, a restore or a removal does is the CLI's to say.
import { useState } from "react"
import { Folders } from "@/components/folders"
import { Field, FormDialog } from "@/components/form-dialog"
import { Block, List, Page, Problem, Row } from "@/components/page"
import { Projects } from "@/components/projects"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { plural } from "@/lib/hashstack"
import { usePanel, useRead, type Ask, type Body } from "@/lib/panel"
import { useUnsaved } from "@/lib/unsaved"
import type { BackupListed, ProfileShown, State } from "../../../src/contract.ts"
import { WORDS } from "../../../src/words.ts"

const W = WORDS.profiles
type Stack = NonNullable<ProfileShown["stack"]>

/** The categories a profile turns on, in the rail's order, each with its saved choice. */
const chosen = (s: State, stack: Stack) =>
  s.stack.categories.flatMap((c) => {
    const to = stack.categories[c.id]
    if (to === undefined || to === "off") return []
    const choice = "preset" in to ? (c.presets.find((p) => p.id === to.preset)?.title ?? to.preset) : `${WORDS.mode.ownMix} (${plural(to.ownMix.length, WORDS.home.skill)})`
    return [{ id: c.id, title: c.title, choice }]
  })

/** What a profile holds, one fact per label, one line each. */
function Facts({ s, shown: { stack, ruleFiles } }: { s: State; shown: ProfileShown }) {
  const facts: [string, string[]][] = [
    ...(stack
      ? ([
          [W.categories, chosen(s, stack).map((c) => `${c.title}: ${c.choice}`)],
          [W.apps, stack.connected.map((id) => s.connectors.find((c) => c.name === id)?.title ?? id)],
          [W.disabled, stack.disabled.map((d) => d.label)],
          [W.plugins, Object.entries(stack.plugins).map(([id, on]) => `${id}: ${on ? WORDS.state.enabled : WORDS.state.disabled}`)],
        ] satisfies [string, string[]][])
      : []),
    [W.ruleFiles, ruleFiles.map((f) => f.path)],
  ]
  return (
    <dl className="mt-1.5 grid grid-cols-[132px_minmax(0,1fr)] gap-x-4 gap-y-1.5 max-[440px]:grid-cols-1 max-[440px]:gap-y-0">
      {facts.map(([label, lines]) => (
        <div key={label} className="contents">
          <dt>{label}</dt>
          <dd className="text-foreground max-[440px]:mb-2">
            {(lines.length ? lines : [W.nothing]).map((line) => (
              <span key={line} className="block">
                {line}
              </span>
            ))}
          </dd>
        </div>
      ))}
    </dl>
  )
}

function ProfileRow({ s, name, blocked, run }: { s: State; name: string; blocked: boolean; run: (body: Body, ask: Ask) => void }) {
  const { data, error } = useRead<ProfileShown>(`/api/profile?name=${encodeURIComponent(name)}`)
  const { active, examples } = s.rules.profiles
  const example = examples.includes(name)
  const on = data?.stack ? chosen(s, data.stack).map((c) => c.title) : []
  return (
    <Row
      data-profile={name}
      name={
        <>
          {name}
          {name === active && <span className="ml-2.5 text-[13px] font-medium text-ok">{W.inUse}</span>}
        </>
      }
      sub={
        <>
          {example && <p>{W.example}</p>}
          {error && <Problem text={`${WORDS.home.couldntCheck}: ${error}`} />}
          {data && (
            <>
              <p>{!data.stack ? W.rulesOnly : on.length ? on.join(", ") : W.everythingOff}</p>
              <details className="mt-1">
                <summary className="w-max cursor-pointer text-primary underline-offset-3 hover:underline">{W.holds}</summary>
                <Facts s={s} shown={data} />
              </details>
            </>
          )}
        </>
      }
      action={
        name !== active && (
          <div className="flex gap-2">
            <Button variant="outline" size="sm" aria-label={`${W.use} ${name}`} disabled={blocked} onClick={() => run({ action: "profile-use", name }, { ok: `${W.use} ${name}`, body: W.useNote })}>
              {W.use}
            </Button>
            {!example && (
              <Button variant="ghost" size="sm" aria-label={`${W.remove} ${name}`} onClick={() => run({ action: "profile-remove", name }, { ok: `${W.remove} ${name}`, body: W.removeNote })}>
                {W.remove}
              </Button>
            )}
          </div>
        )
      }
    />
  )
}

/** Save under a name: used from now on (`profile save`), or only kept (`profile new`). */
function SaveDialog({ s, onClose }: { s: State; onClose: () => void }) {
  const { act } = usePanel()
  const [name, setName] = useState("")
  const [use, setUse] = useState(true)
  const [error, setError] = useState<string | null>(null)
  return (
    <FormDialog
      id="profile-save"
      title={W.saveTitle}
      ready={new RegExp(s.profileRules.name).test(name)}
      error={error}
      onClose={onClose}
      onSubmit={() => {
        setError(null)
        void act({ action: use ? "profile-save" : "profile-new", name }, { ok: W.save, failed: setError, confirmed: onClose })
      }}
    >
      <Field id="profile-name" label={W.name} note={W.nameHint}>
        <Input id="profile-name" autoFocus autoComplete="off" spellCheck={false} aria-describedby="profile-name-note" value={name} onChange={(e) => setName(e.target.value)} />
      </Field>
      <label className="flex items-start gap-2.5">
        <Checkbox id="profile-active" className="mt-1" checked={use} onCheckedChange={(v) => setUse(v === true)} />
        <span>
          {W.makeActive}
          <span className="block text-[13px] text-muted-foreground">{W.makeActiveNote}</span>
        </span>
      </label>
    </FormDialog>
  )
}

function Backups({ run }: { run: (body: Body, ask: Ask) => void }) {
  const { running } = usePanel()
  const { data, error } = useRead<BackupListed[]>("/api/backups")
  return (
    <Block
      id="backups"
      title={W.backups}
      action={
        <Button id="backup" variant="outline" size="sm" disabled={running} onClick={() => run({ action: "backup" }, { ok: W.backUp })}>
          {W.backUp}
        </Button>
      }
    >
      {error && <Problem text={`${WORDS.home.couldntCheck}: ${error}`} />}
      {data && (
        <List>
          {[...data].reverse().map((b) => {
            const when = new Date(b.created).toLocaleString("en-GB", { day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" })
            return (
              <Row
                key={b.id}
                data-backup={b.id}
                name={when}
                sub={b.files.map((f) => `~/${f}`).join(", ") || W.emptyBackup}
                action={
                  <Button variant="outline" size="sm" aria-label={`${W.restore} ${when}`} disabled={running} onClick={() => run({ action: "backup-restore", backup: b.id }, { ok: W.restore, body: W.restoreNote(when) })}>
                    {W.restore}
                  </Button>
                }
              />
            )
          })}
          {data.length === 0 && <Row name={<span className="font-normal text-muted-foreground">{W.noBackups}</span>} />}
        </List>
      )}
    </Block>
  )
}

export function ProfilesPage({ s }: { s: State }) {
  const { act, running } = usePanel()
  const [saving, setSaving] = useState(false)
  const [refused, setRefused] = useState<string | null>(null)
  const run = (body: Body, ask: Ask) => {
    setRefused(null)
    void act(body, { ...ask, failed: setRefused })
  }
  // A switch would replace the choices the unsaved changes were made against, and a save would leave them out.
  const unsaved = useUnsaved().length > 0
  const { active, list, examples } = s.rules.profiles
  const saved = list.map((p) => p.name).sort((a, b) => Number(b === active) - Number(a === active))
  return (
    <Page
      route="profiles"
      title={WORDS.page.profiles}
      lede={W.lede}
      action={
        <Button id="profile-save-open" variant="outline" disabled={running || unsaved} onClick={() => setSaving(true)}>
          {W.save}
        </Button>
      }
    >
      {refused && <Problem text={refused} />}
      {unsaved && (
        <p id="profiles-unsaved" role="status" className="mb-3 text-[13.5px] text-warn">
          {W.unsaved}
        </p>
      )}
      <List id="profiles-list">
        {saved.length === 0 && <Row name={<span className="font-normal text-muted-foreground">{W.none}</span>} />}
        {[...saved, ...examples].map((name) => (
          <ProfileRow key={name} s={s} name={name} blocked={running || unsaved} run={run} />
        ))}
      </List>
      <Folders s={s} />
      <Backups run={run} />
      <Projects s={s} />
      {saving && <SaveDialog s={s} onClose={() => setSaving(false)} />}
    </Page>
  )
}
