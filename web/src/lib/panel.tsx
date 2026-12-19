// Panel-wide state: one data hook per contract (`useStatus` for `status
// --json`), the one action that may run at a time, and a promise-based
// confirm every action goes through. Every action is previewed first (the
// server refuses one that wasn't), and its confirm lists the preview's steps
// in run order (components/confirm-steps.tsx).
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react"
import { api, previewAction, streamAction, stripAnsi, TOKEN } from "@/lib/hashstack"
import { unsaved } from "@/lib/unsaved"
import type { Health, State, Steps } from "../../../src/contract.ts"

export type Activity = { title: string; command: string; log: string; status: "running" | "ok" | "failed" }
export type ConfirmRequest = {
  title: string
  body: ReactNode
  ok: string
  destructive?: boolean
  /** The previews of what OK runs: their steps are listed in run order. */
  steps?: Steps[]
  /** Said when the previews have no step. */
  empty?: string
}
export type Body = { action: string } & Record<string, unknown>
/** What `act` asks with: the dialog's words. The title defaults to the action's own (WORDS.action). */
export type Ask = Omit<ConfirmRequest, "title" | "steps" | "body"> & {
  title?: string
  body?: ReactNode
  /** Where a refused preview's message goes; the panel's error line by default. */
  failed?: (message: string) => void
  /** Called once OK is pressed, before anything runs (a sheet closes, so the output shows). */
  confirmed?: () => void
}
type Pending = ConfirmRequest & { resolve: (ok: boolean) => void }

type Panel = {
  state: State | null
  error: string | null
  running: boolean
  activity: Activity | null
  closeActivity: () => void
  reload: () => Promise<State | null>
  /**
   * Previews each body, asks once with every step listed, then runs them in
   * order, stopping at the first that fails. Resolves to the last exit code,
   * or null when the preview failed, the person cancelled, or another `act`
   * was still under way: one at a time, so no confirm can change under the pointer.
   */
  act: (bodies: Body | Body[], ask: Ask) => Promise<number | null>
  pending: Pending | null
  /** Answers the pending confirm. */
  settle: (ok: boolean) => void
}

const Ctx = createContext<Panel | null>(null)
export const usePanel = () => useContext(Ctx)!
/** The last `status --json` (null until it answers), why it couldn't be read, and a re-read. */
export function useStatus(): { status: State | null; error: string | null; reload: () => Promise<State | null> } {
  const { state, error, reload } = usePanel()
  return { status: state, error, reload }
}

/** A GET from the local server, asked again after each status read. */
export function useRead<T>(path: string): { data: T | null; error: string | null } {
  const { state } = usePanel()
  const [read, setRead] = useState<{ data: T | null; error: string | null }>({ data: null, error: null })
  useEffect(() => {
    let stale = false
    api(path)
      .then((r) => r.json() as Promise<T>)
      .then(
        (data) => !stale && setRead({ data, error: null }),
        (e: Error) => !stale && setRead({ data: null, error: e.message }),
      )
    return () => {
      stale = true
    }
  }, [path, state])
  return read
}

/** The last health answer and the status it was asked after, kept across pages. */
let checked: { after: State; health: Health } | null = null
/**
 * `health --json`, asked after first paint and again after each status read
 * (it may start `claude`, so status never waits for it). `health` is the last
 * answer, null until there is one; while `checking` a newer one is on its way.
 */
export function useHealth(): { health: Health | null; checking: boolean; error: string | null } {
  const { state } = usePanel()
  const [last, setLast] = useState(checked)
  const [failed, setFailed] = useState<{ after: State; message: string } | null>(null)
  useEffect(() => {
    if (!state || checked?.after === state) return
    let stale = false
    api("/api/health")
      .then((r) => r.json() as Promise<Health>)
      .then(
        (health) => !stale && setLast((checked = { after: state, health })),
        (err: Error) => !stale && setFailed({ after: state, message: err.message }),
      )
    return () => {
      stale = true
    }
  }, [state])
  const error = failed && failed.after === state ? failed.message : null
  return { health: last?.health ?? null, checking: !error && last?.after !== state, error }
}

export function PanelProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<State | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [activity, setActivity] = useState<Activity | null>(null)
  const [running, setRunning] = useState(false)
  const [pending, setPending] = useState<Pending | null>(null)
  const acting = useRef(false)
  const reads = useRef(0)

  const reload = useCallback(async () => {
    const read = ++reads.current
    try {
      const s = (await (await api("/api/state")).json()) as State
      // A read asked before a later one may answer after it, with what was true then.
      if (read === reads.current) (setState(s), setError(null))
      return s
    } catch (err) {
      if (read !== reads.current) return null
      setError(TOKEN ? `Couldn't read your stack: ${(err as Error).message}` : "This page needs the link that `hashstack ui` printed. Open that link instead.")
      return null
    }
  }, [])

  useEffect(() => {
    reload()
  }, [reload])

  const run = useCallback(
    async (body: Body) => {
      setActivity({ title: "Running", command: "", log: "", status: "running" })
      let exit = 1
      try {
        exit = await streamAction(body, (e) =>
          setActivity((a) => a && { ...a, command: e.command ?? a.command, log: a.log + (e.out ? stripAnsi(e.out) : "") }),
        )
      } catch (err) {
        setActivity((a) => a && { ...a, log: `${a.log}\n${(err as Error).message}\n` })
      }
      setActivity((a) => a && { ...a, title: exit === 0 ? "Finished" : `Stopped with exit code ${exit}`, status: exit === 0 ? "ok" : "failed" })
      if (exit === 0 && body.action === "skill-remove") unsaved.forget(String(body.id))
      return exit
    },
    [],
  )

  const confirm = useCallback((req: ConfirmRequest) => new Promise<boolean>((resolve) => setPending({ ...req, resolve })), [])
  const act = useCallback(
    async (bodies: Body | Body[], ask: Ask) => {
      // The server runs one action at a time (the skills lockfile and rule files aren't safe to write concurrently).
      if (acting.current) return null
      acting.current = true
      setError(null)
      const list = Array.isArray(bodies) ? bodies : [bodies]
      let exit = 0
      try {
        let steps: Steps[]
        try {
          steps = await Promise.all(list.map(previewAction))
        } catch (err) {
          if (ask.failed) ask.failed((err as Error).message)
          else setError(`Couldn't preview this: ${(err as Error).message}`)
          return null
        }
        const destructive = ask.destructive ?? steps.some((p) => p.steps.some((x) => x.destructive))
        const { failed: _f, confirmed: _c, ...words } = ask
        if (!(await confirm({ ...words, title: ask.title ?? steps[0].title, body: ask.body ?? null, steps, destructive }))) return null
        ask.confirmed?.()
        setRunning(true)
        for (const body of list) if ((exit = await run(body)) !== 0) break
      } finally {
        // Both before the reread: a button that looks ready has to answer.
        acting.current = false
        setRunning(false)
      }
      await reload()
      return exit
    },
    [confirm, reload, run],
  )
  const settle = useCallback(
    (ok: boolean) => {
      pending?.resolve(ok)
      setPending(null)
    },
    [pending],
  )

  return (
    <Ctx.Provider
      value={{ state, error, running, activity, closeActivity: () => setActivity(null), reload, act, pending, settle }}
    >
      {children}
    </Ctx.Provider>
  )
}
