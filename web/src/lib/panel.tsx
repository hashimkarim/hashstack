// Panel-wide state: the last `status --json`, the one action that may run at a
// time, and a promise-based confirm dialog every action goes through.
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react"
import { api, streamAction, stripAnsi, TOKEN } from "@/lib/hashstack"
import type { State } from "../../../src/contract.ts"

export type Activity = { title: string; command: string; log: string; status: "running" | "ok" | "failed" }
export type ConfirmRequest = {
  title: string
  body: ReactNode
  ok: string
  /** Ask for a name as well; the dialog then resolves to the trimmed text. */
  input?: { label: string; placeholder: string }
  destructive?: boolean
}
type Pending = ConfirmRequest & { resolve: (v: string | null) => void }

type Panel = {
  state: State | null
  error: string | null
  running: boolean
  activity: Activity | null
  closeActivity: () => void
  reload: () => Promise<State | null>
  run: (action: string, name?: string | null, extra?: Record<string, unknown>) => Promise<number>
  /** Resolves to "" (or the typed name) on OK, null on cancel. */
  confirm: (req: ConfirmRequest) => Promise<string | null>
  pending: Pending | null
  settle: (v: string | null) => void
  fail: (msg: string) => void
}

const Ctx = createContext<Panel | null>(null)
export const usePanel = () => useContext(Ctx)!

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
    async (action: string, name: string | null = null, extra: Record<string, unknown> = {}) => {
      // The server runs one action at a time (the skills lockfile and rule files aren't safe to write concurrently).
      if (busy.current) return 1
      busy.current = true
      setRunning(true)
      setActivity({ title: "Running", command: "", log: "", status: "running" })
      let exit = 1
      try {
        exit = await streamAction({ action, name, ...extra }, (e) =>
          setActivity((a) => a && { ...a, command: e.command ?? a.command, log: a.log + (e.out ? stripAnsi(e.out) : "") }),
        )
      } catch (err) {
        setActivity((a) => a && { ...a, log: `${a.log}\n${(err as Error).message}\n` })
      }
      setActivity((a) => a && { ...a, title: exit === 0 ? "Finished" : `Stopped with exit code ${exit}`, status: exit === 0 ? "ok" : "failed" })
      busy.current = false
      setRunning(false)
      await reload()
      return exit
    },
    [reload],
  )

  const confirm = useCallback((req: ConfirmRequest) => new Promise<string | null>((resolve) => setPending({ ...req, resolve })), [])
  const settle = useCallback(
    (v: string | null) => {
      pending?.resolve(v)
      setPending(null)
    },
    [pending],
  )

  return (
    <Ctx.Provider
      value={{ state, error, running, activity, closeActivity: () => setActivity(null), reload, run, confirm, pending, settle, fail: setError }}
    >
      {children}
    </Ctx.Provider>
  )
}
