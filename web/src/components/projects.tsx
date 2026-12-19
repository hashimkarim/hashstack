// Project folders whose skills are listed too, and Try in one project: a
// category's choice, or single skills, installed into one listed folder. The
// folders come with `status`; each button previews its action first.
import { useState } from "react"
import { Field, FormDialog } from "@/components/form-dialog"
import { Block, List, Problem, Row } from "@/components/page"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import { usePanel, type Ask, type Body } from "@/lib/panel"
import { useUnsaved } from "@/lib/unsaved"
import type { SkillRef, State } from "../../../src/contract.ts"
import { WORDS } from "../../../src/words.ts"

const W = WORDS.projects
/** The Choice list's entry for single skills; a preset id is never empty. */
const OWN = ""

function TryDialog({ s, project, shown, onClose }: { s: State; project: string; shown: string; onClose: () => void }) {
  const { act } = usePanel()
  const categories = s.stack.categories.filter((c) => !c.comingSoon)
  const [category, setCategory] = useState(categories[0])
  const firstChoice = (c: typeof category) => (c.presets.find((p) => p.recommended) ?? c.presets[0])?.id ?? OWN
  const [choice, setChoice] = useState(firstChoice(category))
  const [picks, setPicks] = useState<SkillRef[]>([])
  const [error, setError] = useState<string | null>(null)
  const skills = category.sources.flatMap((x) => (x.kind === "skills-cli" ? x.skills.map((k) => ({ ...k, repo: x.repo })) : []))
  const preset = category.presets.find((p) => p.id === choice)
  return (
    <FormDialog
      id="try"
      title={W.tryTitle}
      note={W.tryNote}
      ready={Boolean(preset) || picks.length > 0}
      error={error}
      onClose={onClose}
      onSubmit={() => {
        setError(null)
        const what = preset ? { preset: preset.id } : { picks }
        void act({ action: "try", category: category.id, ...what, project }, { ok: W.install, failed: setError, confirmed: onClose })
      }}
    >
      <p className="text-[13.5px]">
        <span className="font-medium">{W.folder}:</span> <code className="font-mono text-[13px] wrap-anywhere">{shown}</code>
      </p>
      <Field id="try-category" label={W.category}>
        <NativeSelect
          id="try-category"
          className="w-full"
          value={category.id}
          onChange={(e) => {
            const next = categories.find((c) => c.id === e.target.value)!
            setCategory(next)
            setChoice(firstChoice(next))
            setPicks([])
          }}
        >
          {categories.map((c) => (
            <NativeSelectOption key={c.id} value={c.id}>
              {c.title}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </Field>
      <Field id="try-choice" label={W.choice} note={preset?.about}>
        <NativeSelect id="try-choice" className="w-full" value={choice} onChange={(e) => setChoice(e.target.value)}>
          {category.presets.map((p) => (
            <NativeSelectOption key={p.id} value={p.id}>
              {p.title}
            </NativeSelectOption>
          ))}
          <NativeSelectOption value={OWN}>{WORDS.ui.pickMyOwn}</NativeSelectOption>
        </NativeSelect>
      </Field>
      {!preset && (
        <fieldset id="try-skills">
          <legend className="mb-1.5 text-[13px] font-medium">{W.skills}</legend>
          <div className="max-h-[32svh] overflow-y-auto rounded-lg border border-border">
            {skills.map((k) => (
              <label key={k.ref} className="flex items-start gap-2.5 px-3 py-2 hover:bg-accent/50 [&+&]:border-t [&+&]:border-border">
                <Checkbox className="mt-1" data-ref={k.ref} checked={picks.includes(k.ref)} onCheckedChange={(v) => setPicks((p) => (v === true ? [...p, k.ref] : p.filter((x) => x !== k.ref)))} />
                <span className="min-w-0">
                  {/* Two sources may offer the same name. */}
                  <span className="font-mono text-[13px] wrap-anywhere">{k.name}</span> <span className="inline-block text-xs text-muted-foreground wrap-anywhere">{k.repo}</span>
                  {k.description && <span className="line-clamp-2 text-[13px] text-muted-foreground">{k.description}</span>}
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      )}
    </FormDialog>
  )
}

export function Projects({ s }: { s: State }) {
  const { act, running } = usePanel()
  // A switch of a skill in the folder would be left pointing at nothing.
  const unsaved = useUnsaved().length > 0
  const [dir, setDir] = useState("")
  const [trying, setTrying] = useState<number | null>(null)
  const [refused, setRefused] = useState<string | null>(null)
  const run = (body: Body, ask: Ask) => {
    setRefused(null)
    return act(body, { ...ask, failed: setRefused })
  }
  return (
    <Block id="projects" title={W.title}>
      <p className="-mt-1 mb-2.5 max-w-[68ch] text-[13.5px] text-muted-foreground">{W.note}</p>
      <List id="projects-list">
        {s.projects.map((path, i) => (
          <Row
            key={path}
            data-project={path}
            name={<code className="font-mono text-sm font-medium">{s.projectsDisplay[i]}</code>}
            action={
              <div className="flex gap-2">
                <Button variant="outline" size="sm" aria-label={`${W.try}: ${s.projectsDisplay[i]}`} disabled={running} onClick={() => setTrying(i)}>
                  {W.try}
                </Button>
                <Button variant="ghost" size="sm" aria-label={`${W.remove} ${s.projectsDisplay[i]}`} disabled={running || unsaved} onClick={() => run({ action: "projects-remove", dir: path }, { ok: W.remove })}>
                  {W.remove}
                </Button>
              </div>
            }
          />
        ))}
        {s.projects.length === 0 && <Row name={<span className="font-normal text-muted-foreground">{W.none}</span>} />}
      </List>
      {refused && <Problem text={refused} />}
      <form
        className="mt-3 flex gap-2"
        onSubmit={async (e) => {
          e.preventDefault()
          // The page shows folders as ~/…, so one may be typed that way; the server takes full paths only.
          const full = dir.trim().replace(/^~(?=[\\/])/, () => s.home)
          if (full && (await run({ action: "projects-add", dir: full }, { ok: W.add })) === 0) setDir("")
        }}
      >
        <Input id="project-dir" aria-label={W.placeholder} placeholder={W.placeholder} autoComplete="off" spellCheck={false} className="h-8 max-w-[420px]" value={dir} onChange={(e) => setDir(e.target.value)} />
        <Button id="project-add" type="submit" variant="outline" size="sm" className="h-8" disabled={running || !dir.trim()}>
          {W.add}
        </Button>
      </form>
      {trying !== null && s.projects[trying] && <TryDialog s={s} project={s.projects[trying]} shown={s.projectsDisplay[trying]} onClose={() => setTrying(null)} />}
    </Block>
  )
}
