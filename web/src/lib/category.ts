// What the unsaved changes say about one category: which choice is selected,
// and whether a skill's switch is on. It only reads the intents back, in
// order; what applying them does (a skill that takes another's place, what is
// installed) is the CLI's, and the Apply steps show it.
import { unsaved } from "@/lib/unsaved"
import type { CardSkill, Category, Intent, SkillRef } from "../../../src/contract.ts"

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

/** Chooses in a category. It replaces the category's other unsaved changes; going back to the saved choice leaves none. */
export function choose(c: Category, to: To, intents: readonly Intent[]) {
  if (same(to, choiceOf(c, intents))) return
  const rest = intents.filter((x) => !inside(c, x))
  if (same(to, c.mode)) return unsaved.set(rest)
  // Picking your own starts from what is on the page, so a choice made before it stays.
  unsaved.set([...(to === "ownMix" ? intents : rest), { kind: "choose", category: c.id, to }])
}

/** Switches one skill: undoes its own unsaved switch when that is enough, else adds the CLI's intents for it. */
export function switchSkill(c: Category, skill: CardSkill, on: boolean, intents: readonly Intent[]) {
  const rest = intents.filter((x) => !skill.toggle.some((t) => same(t, x)) && !(x.kind === "skill" && inside(c, x) && x.ref === skill.ref))
  if (willBeOn(c, skill, rest) === on) return unsaved.set(rest)
  const own: Intent[] = skill.toggle[0]?.on === on ? skill.toggle : [{ kind: "skill", category: c.id, ref: skill.ref, on }]
  unsaved.set([...rest, ...own])
}

/** Enable all or Disable all: one `source` intent, in place of the source's other switches. */
export function switchSource(c: Category, source: string, on: boolean, intents: readonly Intent[]) {
  const rest = intents.filter((x) => !(inside(c, x) && ((x.kind === "skill" && sourceOf(x.ref) === source) || (x.kind === "source" && x.source === source))))
  unsaved.set([...rest, { kind: "source", category: c.id, source, on }])
}
