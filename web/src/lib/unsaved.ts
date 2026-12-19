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

export const unsaved = {
  add: (intent: Intent) => set([...intents, intent]),
  /** A page's rewrite of the list: a later choice or switch takes the place of the one it undoes. */
  set,
  /** Drops one change (its Cancel in the drawer). */
  remove: (index: number) => set(intents.filter((_, i) => i !== index)),
  /** After an apply: drops the changes it sent, keeping any made while it ran. */
  drop: (sent: readonly Intent[]) => set(intents.filter((x) => !sent.includes(x))),
  /** Cancel all. */
  clear: () => set([]),
}

/** The unsaved intents, in order; the top bar shows how many. */
export const useUnsaved = () => useSyncExternalStore(subscribe, () => intents)
