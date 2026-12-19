// What the unsaved changes say about one category: which choice is selected,
// and whether a skill's switch is on. It only reads the intents back, in
// order; what applying them does (a skill that takes another's place, what is
// installed) is the CLI's, and the Apply steps show it.
import { unsaved, useUnsaved } from "@/lib/unsaved"
import { useStatus } from "@/lib/panel"
import type { CardSkill, Category, Intent, SkillRef, SkillSwitch, State } from "../../../src/contract.ts"
import { WORDS } from "../../../src/words.ts"

type To = Extract<Intent, { kind: "choose" }>["to"]
type Inside = Extract<Intent, { category: string }>

/** JSON text compares intents: the keys always come in the same order. */
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
const inside = (c: Category, x: Intent): x is Inside => "category" in x && x.category === c.id
const sourceOf = (ref: SkillRef) => ref.slice(0, ref.indexOf(":"))

/** The choice the page shows selected: the last one chosen, or your own mix once a skill was switched after it. */
export function choiceOf(c: Category, intents: readonly Intent[]): To {
  const last = intents.filter((x) => inside(c, x)).at(-1)
  return !last ? c.mode : last.kind === "choose" ? last.to : "ownMix"
}

/** Whether a skill's switch is on as it is now, before any unsaved change. */
export const isOn = (c: Category, skill: CardSkill) => (skill.toggle.length ? !skill.toggle[0].on : c.picks.includes(skill.ref))

/** Whether a skill's switch is on once the unsaved changes are read back over it. */
export function willBeOn(c: Category, skill: CardSkill, intents: readonly Intent[]): boolean {
  let on = isOn(c, skill)
  // A choice decides only the skills it has or had; a hand disable wins over any choice.
  const byHand = skill.toggle.length > 0 && skill.toggle.every((x) => x.kind === "disk")
  let chosen = c.picks.includes(skill.ref)
  for (const x of intents) {
    if (x.kind === "disk" && x.id === skill.id) on = x.on
    if (!inside(c, x)) continue
    if (x.kind === "skill" && x.ref === skill.ref) on = chosen = x.on
    if (x.kind === "source" && x.source === sourceOf(skill.ref)) {
      chosen = x.on
      if (!byHand) on = x.on
    }
    if (x.kind === "choose" && x.to !== "ownMix") {
      const { to } = x
      const has = to !== "off" && (c.presets.find((p) => p.id === to.preset)?.picks.includes(skill.ref) ?? false)
      if (has !== chosen && !byHand) on = has
      chosen = has
    }
  }
  return on
}

const skillsOf = (c: Category) => c.sources.flatMap((x) => (x.kind === "skills-cli" ? x.skills : []))

/** The changes without the ones `gone` picks in this category. A dropped switch takes its other half with it: the CLI refuses a skill's `disk` half alone. */
function without(c: Category, intents: readonly Intent[], gone: (x: Inside) => boolean): Intent[] {
  const refs = intents.flatMap((x) => (inside(c, x) && x.kind === "skill" && gone(x) ? [x.ref] : []))
  const halves = skillsOf(c).flatMap((k) => (refs.includes(k.ref) ? k.toggle : []))
  return intents.filter((x) => !(inside(c, x) && gone(x)) && !halves.some((h) => same(h, x)))
}

/** Chooses in a category. It replaces the category's other unsaved changes; going back to the saved choice leaves none. */
export function choose(c: Category, to: To, intents: readonly Intent[]) {
  if (same(to, choiceOf(c, intents))) return
  const rest = without(c, intents, () => true)
  if (same(to, c.mode)) return unsaved.set(rest)
  // Picking your own starts from what is on the page, so a choice made before it stays.
  unsaved.set([...(to === "ownMix" ? intents : rest), { kind: "choose", category: c.id, to }])
}

export const presetOf = (c: Category, to: To) => (typeof to === "string" ? undefined : c.presets.find((p) => p.id === to.preset))

/** What the category will be on, in words; null while it is off. */
export function chosen(c: Category, intents: readonly Intent[]): string | null {
  const to = choiceOf(c, intents)
  return to === "off" ? null : (presetOf(c, to)?.title ?? WORDS.mode.ownMix)
}

/**
 * A category's one On/Off switch, the same on the rail, Home and Setup: on
 * takes the choice in use, or else the recommended one. `preset` is the one
 * it is on, or would be.
 */
export function useCategorySwitch(c: Category) {
  const intents = useUnsaved()
  const to = choiceOf(c, intents)
  const recommended = c.presets.find((p) => p.recommended) ?? c.presets[0]
  return {
    on: to !== "off",
    preset: to === "off" ? recommended : presetOf(c, to),
    title: chosen(c, intents),
    unsaved: intents.some((x) => inside(c, x)),
    turn: (next: boolean) => choose(c, !next ? "off" : c.mode !== "off" ? c.mode : { preset: recommended.id }, intents),
  }
}

/** The changes once one skill is switched: its own unsaved switch undone when that is enough, else the CLI's intents for it added. */
function switched(c: Category, skill: CardSkill, on: boolean, intents: readonly Intent[]): readonly Intent[] {
  const rest = intents.filter((x) => !skill.toggle.some((t) => same(t, x)) && !(x.kind === "skill" && inside(c, x) && x.ref === skill.ref))
  if (willBeOn(c, skill, rest) === on) return rest
  const own: Intent[] = skill.toggle[0]?.on === on ? skill.toggle : [{ kind: "skill", category: c.id, ref: skill.ref, on }]
  return [...rest, ...own]
}

export const switchSkill = (c: Category, skill: CardSkill, on: boolean, intents: readonly Intent[]) => unsaved.set([...switched(c, skill, on, intents)])

/** Enable all with the source's whole listing closed: the switch of each skill shown, so none installs that isn't on the page. */
export function enableShown(c: Category, source: string, shown: CardSkill[], intents: readonly Intent[]) {
  const rest: readonly Intent[] = without(c, intents, (x) => x.kind === "source" && x.source === source && !x.on)
  unsaved.set([...shown.reduce((xs, k) => (willBeOn(c, k, xs) ? xs : switched(c, k, true, xs)), rest)])
}

/** The whole source, shown in full or not: one `source` intent, in place of the source's other switches. */
export function switchSource(c: Category, source: string, on: boolean, intents: readonly Intent[]) {
  const rest = without(c, intents, (x) => (x.kind === "skill" && sourceOf(x.ref) === source) || (x.kind === "source" && x.source === source))
  unsaved.set([...rest, { kind: "source", category: c.id, source, on }])
}

/** Cancels one change, with the other half of the switch it belongs to. */
export function cancel(s: State, intent: Intent, intents: readonly Intent[]) {
  const whole = s.stack.categories.flatMap(skillsOf).find((k) => k.toggle.length > 1 && k.toggle.some((t) => same(t, intent)))?.toggle ?? []
  unsaved.set(intents.filter((x) => x !== intent && !whole.some((t) => same(t, x))))
}

/**
 * A skill's switch away from its category's page (All skills, its details),
 * `skill` being its row id or ref. A choice or "Disable all" made on a
 * category's page counts here too, so every page shows the same switch.
 */
export function useSkillSwitch(skill: string | null, toggle: SkillSwitch[]): { on: boolean; unsaved: boolean; flip: () => void } {
  const intents = useUnsaved()
  const { status } = useStatus()
  const was = toggle.length > 0 && !toggle[0].on
  const cards = (status?.stack.categories ?? []).flatMap((c) => skillsOf(c).flatMap((k) => (k.toggle.length && (k.id === skill || k.ref === skill) ? [{ c, k }] : [])))
  // While it is on, the categories that choose it keep it on; the others have no say.
  const choosing = cards.filter(({ c, k }) => c.picks.includes(k.ref))
  const deciding = was && choosing.length ? choosing : cards
  const on = deciding.length ? deciding.some(({ c, k }) => willBeOn(c, k, intents)) : was !== (toggle.length > 0 && toggle.every((t) => intents.some((x) => same(x, t))))
  const flip = () => {
    if (deciding.length) switchSkill(deciding[0].c, deciding[0].k, !on, intents)
    else unsaved.set(on === was ? [...intents, ...toggle] : intents.filter((x) => !toggle.some((t) => same(t, x))))
  }
  return { on, unsaved: on !== was, flip }
}
