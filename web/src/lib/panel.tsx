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
  /** Ask for a name as well; the dialog then resolves to the trimmed text. */
  input?: { label: string; placeholder: string }
  destructive?: boolean
  /** The previews of what OK runs: their steps are listed in run order. */
  steps?: Steps[]
  /** Said when the previews have no step. */
  empty?: string
}
export type Body = { action: string } & Record<string, unknown>
/** What `act` asks with: the dialog's words. The title defaults to the action's own (WORDS.action). */
export type Ask = Omit<ConfirmRequest, "title" | "steps" | "input" | "body"> & {
  title?: string
  body?: ReactNode
  /** Where a refused preview's message goes; the panel's error line by default. */
  failed?: (message: string) => void
  /** Called once OK is pressed, before anything runs (a sheet closes, so the output shows). */
  confirmed?: () => void
}
type Pending = ConfirmRequest & { resolve: (v: string | null) => void }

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
   * or null when the preview failed or the person cancelled.
   */
  act: (bodies: Body | Body[], ask: Ask) => Promise<number | null>
  /** Resolves to "" (or the typed name) on OK, null on cancel. */
  confirm: (req: ConfirmRequest) => Promise<string | null>
  pending: Pending | null
  settle: (v: string | null) => void
  fail: (msg: string) => void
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
  const busy = useRef(false)

  const reload = useCallback(async () => {
    try {
      const s = (await (await api("/api/state")).json()) as State
      setState(s)
      return s
    } catch (err) {
      setError(TOKEN ? `Couldn't read your stack: ${(err as Error).message}` : "This page needs the link that `hashstack ui` printed. Open that link instead.")
      return null
    }
  }, [])

  useEffect(() => {
    reload()
  }, [reload])

  const run = useCallback(
    async (body: Body) => {
      // The server runs one action at a time (the skills lockfile and rule files aren't safe to write concurrently).
      if (busy.current) return 1
      busy.current = true
      setRunning(true)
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
      busy.current = false
      setRunning(false)
      await reload()
      return exit
    },
    [reload],
  )

  const confirm = useCallback((req: ConfirmRequest) => new Promise<string | null>((resolve) => setPending({ ...req, resolve })), [])
  const act = useCallback(
    async (bodies: Body | Body[], ask: Ask) => {
      const list = Array.isArray(bodies) ? bodies : [bodies]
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
      if ((await confirm({ ...words, title: ask.title ?? steps[0].title, body: ask.body ?? null, steps, destructive })) == null) return null
      ask.confirmed?.()
      let exit = 0
      for (const body of list) if ((exit = await run(body)) !== 0) break
      return exit
    },
    [confirm, run],
  )
  const settle = useCallback(
    (v: string | null) => {
      pending?.resolve(v)
      setPending(null)
    },
    [pending],
  )

  return (
    <Ctx.Provider
      value={{ state, error, running, activity, closeActivity: () => setActivity(null), reload, act, confirm, pending, settle, fail: setError }}
    >
      {children}
    </Ctx.Provider>
  )
}
