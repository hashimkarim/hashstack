// Custom folders (specs/folders): a saved profile's skills and rules in any
// folder, each row with whether it is behind (`folder list --json`). Every
// button previews its action first; what is written there is the CLI's to say.
import { useState } from "react"
import { Field, FormDialog } from "@/components/form-dialog"
import { Block, List, Problem, Row } from "@/components/page"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import { Switch } from "@/components/ui/switch"
import { fullPath } from "@/lib/hashstack"
import { usePanel, useRead, type Ask, type Body } from "@/lib/panel"
import { cn } from "@/lib/utils"
import type { FolderListed, State } from "../../../src/contract.ts"
import { WORDS } from "../../../src/words.ts"

const W = WORDS.folders
type Include = NonNullable<FolderListed["with"]>[number]
const INCLUDES: { id: Include; label: string; held: string }[] = [
  { id: "own", label: W.own, held: W.withOwn },
  { id: "apps", label: W.apps, held: W.withApps },
  { id: "plugins", label: W.plugins, held: W.withPlugins },
]
const AGENTS = ["claude", "codex", "gemini"] as const
/** The Used by list's entry for hashstack's own folder format. */
const APP = ""

/** "Holds the profile work for Claude Code, with your own skills and connected apps' skills". */
function holds(f: FolderListed) {
  const more = INCLUDES.filter((i) => f.with?.includes(i.id)).map((i) => i.held)
  return `${W.holds} ${f.profile}${f.agent ? ` ${W.holdsFor} ${WORDS.agent[f.agent]}` : ""}${more.length ? `, ${W.holdsWith} ${more.join(", ").replace(/, (?=[^,]*$)/, ` ${W.holdsAnd} `)}` : ""}`
}

/** A new folder, or what one listed already holds: its path and layout stay. */
function FolderDialog({ s, listed, onClose }: { s: State; listed: FolderListed | null; onClose: () => void }) {
  const { act } = usePanel()
  const { active, list } = s.rules.profiles
  const names = list.map((p) => p.name)
  const [dir, setDir] = useState("")
  const [profile, setProfile] = useState(names.find((n) => n === (listed?.profile ?? active)) ?? names[0])
  const [agent, setAgent] = useState<string>(APP)
  const [more, setMore] = useState<Include[]>(listed?.with ?? [])
  const [follow, setFollow] = useState(false)
  const [error, setError] = useState<string | null>(null)
  return (
    <FormDialog
      id="folder"
      title={listed ? W.changeTitle : W.addTitle}
      ready={Boolean(listed || dir.trim())}
      error={error}
      onClose={onClose}
      onSubmit={() => {
        setError(null)
        const where = listed ? { dir: listed.path } : { dir: fullPath(dir, s.home), ...(agent !== APP && { agent }), ...(follow && { follow }) }
        void act({ action: "folder-add", ...where, profile, with: INCLUDES.map((i) => i.id).filter((i) => more.includes(i)) }, { ok: listed ? W.change : W.add, failed: setError, confirmed: onClose })
      }}
    >
      {listed ? (
        <p className="text-[13.5px]">
          <span className="font-medium">{W.folder}:</span> <code className="font-mono text-[13px] wrap-anywhere">{listed.pathDisplay}</code>
        </p>
      ) : (
        <Field id="folder-dir" label={W.folder} note={W.folderNote}>
          <Input id="folder-dir" autoFocus autoComplete="off" spellCheck={false} placeholder={W.placeholder} aria-describedby="folder-dir-note" value={dir} onChange={(e) => setDir(e.target.value)} />
        </Field>
      )}
      <Field id="folder-profile" label={W.profile}>
        <NativeSelect id="folder-profile" className="w-full" value={profile} onChange={(e) => setProfile(e.target.value)}>
          {names.map((n) => (
            <NativeSelectOption key={n} value={n}>
              {n}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </Field>
      {!listed && (
        <Field id="folder-agent" label={W.reader} note={agent === APP ? W.appNote : W.agentNote}>
          <NativeSelect id="folder-agent" className="w-full" aria-describedby="folder-agent-note" value={agent} onChange={(e) => setAgent(e.target.value)}>
            <NativeSelectOption value={APP}>{W.app}</NativeSelectOption>
            {AGENTS.map((a) => (
              <NativeSelectOption key={a} value={a}>
                {WORDS.agent[a]}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </Field>
      )}
      <fieldset aria-describedby="folder-with-note">
        <legend className="mb-1.5 text-[13px] font-medium">{W.also}</legend>
        {INCLUDES.map((i) => (
          <label key={i.id} className="flex items-start gap-2.5 py-1">
            <Checkbox id={`folder-with-${i.id}`} className="mt-1" checked={more.includes(i.id)} onCheckedChange={(v) => setMore((m) => (v === true ? [...m, i.id] : m.filter((x) => x !== i.id)))} />
            {i.label}
          </label>
        ))}
        <p id="folder-with-note" className="mt-1 text-[13px] text-muted-foreground">
          {W.alsoNote}
        </p>
      </fieldset>
      {!listed && (
        <label className="flex items-start gap-2.5">
          <Checkbox id="folder-follow" className="mt-1" checked={follow} onCheckedChange={(v) => setFollow(v === true)} />
          <span>
            {W.follow}
            <span className="block text-[13px] text-muted-foreground">{W.followNote}</span>
          </span>
        </label>
      )}
    </FormDialog>
  )
}

function FolderRow({ f, change, run }: { f: FolderListed; change: () => void; run: (body: Body, ask: Ask) => void }) {
  const { running } = usePanel()
  const { path: dir, pathDisplay: shown, state } = f
  const update = state === "damaged" ? W.repair : W.update
  const follow = `folder-follow-${dir}`
  return (
    <Row
      data-folder={dir}
      name={<code className="font-mono text-sm font-medium">{shown}</code>}
      sub={
        <>
          <p>{holds(f)}</p>
          {state === "error" ? <Problem text={f.error ?? ""} /> : <p className={cn(state === "upToDate" ? "text-ok" : "text-warn")}>{W[state]}</p>}
          <span className="mt-1.5 flex w-max items-center gap-2">
            <Switch id={follow} size="sm" checked={f.follow === true} disabled={running} aria-label={`${W.follow}: ${shown}`} onCheckedChange={(on) => run({ action: "folder-follow", dir, on }, { ok: WORDS.ui.continue, body: on && W.followNote })} />
            <label htmlFor={follow}>{W.follow}</label>
          </span>
        </>
      }
      action={
        <div className="flex gap-2">
          {state !== "upToDate" && state !== "error" && (
            <Button variant="outline" size="sm" aria-label={`${update} ${shown}`} disabled={running} onClick={() => run({ action: "folder-apply", dir }, { ok: update })}>
              {update}
            </Button>
          )}
          <Button variant="outline" size="sm" aria-label={`${W.change} ${shown}`} disabled={running} onClick={change}>
            {W.change}
          </Button>
          <Button variant="ghost" size="sm" aria-label={`${W.remove} ${shown}`} disabled={running} onClick={() => run({ action: "folder-remove", dir }, { ok: W.remove, body: W.removeNote })}>
            {W.remove}
          </Button>
        </div>
      }
    />
  )
}

export function Folders({ s }: { s: State }) {
  const { act, running } = usePanel()
  const { data, error } = useRead<FolderListed[]>("/api/folders")
  const [open, setOpen] = useState<FolderListed | "new" | null>(null)
  const [refused, setRefused] = useState<string | null>(null)
  const run = (body: Body, ask: Ask) => {
    setRefused(null)
    void act(body, { ...ask, failed: setRefused })
  }
  const saved = s.rules.profiles.list.length > 0
  return (
    <Block
      id="folders"
      title={W.title}
      action={
        <Button id="folder-open" variant="outline" size="sm" disabled={running || !saved} onClick={() => setOpen("new")}>
          {W.add}
        </Button>
      }
    >
      <p className="-mt-1 mb-2.5 max-w-[68ch] text-[13.5px] text-muted-foreground">{W.note}</p>
      {refused && <Problem text={refused} />}
      {error && <Problem text={`${WORDS.home.couldntCheck}: ${error}`} />}
      {data && (
        <List id="folders-list">
          {data.map((f) => (
            <FolderRow key={f.path} f={f} change={() => setOpen(f)} run={run} />
          ))}
          {data.length === 0 && <Row name={<span className="font-normal text-muted-foreground">{saved ? W.none : W.noProfile}</span>} />}
        </List>
      )}
      {open && saved && <FolderDialog s={s} listed={open === "new" ? null : open} onClose={() => setOpen(null)} />}
    </Block>
  )
}
