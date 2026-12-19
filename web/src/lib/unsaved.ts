// The client's one unsaved-changes store: the intents the pages collect, in
// the order they were made, until the drawer (W3) previews and applies them
// through `changes-apply`. It holds them and never computes what they do;
// the CLI's preview says that.
import { useSyncExternalStore } from "react"
import type { Intent } from "../../../src/contract.ts"

let intents: readonly Intent[] = []
const listeners = new Set<() => void>()
function set(next: readonly Intent[]) {
  intents = next
  for (const l of listeners) l()
}
const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => listeners.delete(l)
}

/** Whether a switch's intents are all unsaved already. JSON text compares them: the store holds the CLI's own objects. */
export const isUnsaved = (list: readonly Intent[], of: readonly Intent[]) => of.length > 0 && of.every((x) => list.some((y) => JSON.stringify(y) === JSON.stringify(x)))

export const unsaved = {
  add: (intent: Intent) => set([...intents, intent]),
  /** A page's rewrite of the list: a later choice or switch takes the place of the one it undoes. */
  set,
  /** A switch put back before Apply: drops the intents it added. */
  undo: (of: readonly Intent[]) => set(intents.filter((x) => !isUnsaved(of, [x]))),
  /** Drops one change (its Cancel in the drawer). */
  remove: (index: number) => set(intents.filter((_, i) => i !== index)),
  /** After an apply: drops the changes it sent, keeping any made while it ran. */
  drop: (sent: readonly Intent[]) => set(intents.filter((x) => !sent.includes(x))),
  /** After a skill was removed: drops its own switch, which would have the whole batch refused. */
  forget: (id: string) => set(intents.filter((x) => !(x.kind === "disk" && x.id === id))),
  /** Cancel all. */
  clear: () => set([]),
}

/** The unsaved intents, in order; the top bar shows how many. */
export const useUnsaved = () => useSyncExternalStore(subscribe, () => intents)
