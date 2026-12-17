import { useRef, useState, type FormEvent } from "react"
import { Pencil, Plus, Trash2, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Empty, PanelHead } from "@/components/panels"
import { secretLabel, WORDS, type SecretKind } from "../../../src/words.ts"
import type { State, Target } from "../../../src/contract.ts"
import { usePanel } from "@/lib/panel"

type SecretRow = { id: number; key: string; source: string; value: string }
let rowId = 0
const KINDS = Object.keys(WORDS.secret) as SecretKind[]
const toRow = (key = "", ref = ""): SecretRow => {
  const [src, ...rest] = ref.split(":")
  const known = KINDS.some((x) => x === src)
  return { id: ++rowId, key, source: known ? src : "env", value: known ? rest.join(":") : "" }
}
const FIELDS = ["name", "kind", "host", "user", "port", "url", "notes"] as const
type Field = (typeof FIELDS)[number]
type Invalid = { field: Field | `secret-key-${number}` | `secret-value-${number}`; msg: string }

/** The CLI's own rules, sent by the server, so a pasted secret is refused before it leaves the page. */
/** What the page sends to save a target: the form's fields as typed, and the secret references. */
type TargetInput = Record<Field, string> & { secrets: { key: string; ref: string }[] }

function checkTarget(r: State["deployRules"], v: Record<Field, string>, rows: SecretRow[]): Invalid | { target: TargetInput } {
  const looksSecret = new RegExp(r.looksSecret)
  if (looksSecret.test(v.name)) return { field: "name", msg: "That name looks like a secret. Use a short label such as my-site." }
  if (!new RegExp(r.name).test(v.name)) return { field: "name", msg: "Use lowercase letters, digits, dots, dashes or underscores for the name." }
  for (const k of ["kind", "host", "user", "url", "notes"] as const) {
    if (looksSecret.test(v[k])) return { field: k, msg: `That ${k} looks like it contains a secret. Store a reference under Secrets instead.` }
  }
  if (v.port && !(/^\d+$/.test(v.port) && +v.port >= 1 && +v.port <= 65535)) return { field: "port", msg: "Port is a number from 1 to 65535." }
  if (v.url) {
    try {
      if (new URL(v.url).password) return { field: "url", msg: "Take the password out of the URL and add it as a secret reference." }
    } catch {
      // Not a URL the browser can parse; the CLI decides.
    }
  }
  const secrets = []
  for (const row of rows) {
    const key = row.key.trim()
    const value = row.value.trim()
    const ref = `${row.source}:${value}`
    if (!key && !value) continue
    if (looksSecret.test(key)) return { field: `secret-key-${row.id}`, msg: "That secret name looks like a secret itself. Use a label such as SSH_KEY." }
    if (!new RegExp(r.secretKey).test(key)) return { field: `secret-key-${row.id}`, msg: "Secret names are letters, digits and underscores, like SSH_KEY." }
    if (looksSecret.test(row.value) || !r.refs.some((x) => new RegExp(x.pattern).test(ref))) {
      return { field: `secret-value-${row.id}`, msg: `${key}: that doesn't look like a name or path. Type where the secret lives, not the secret itself.` }
    }
    secrets.push({ key, ref })
  }
  return { target: { ...v, secrets } }
}

function TargetDialog({ s, editing, open, onClose }: { s: State; editing: Target | null; open: boolean; onClose: () => void }) {
  const { run } = usePanel()
  const blank = () => Object.fromEntries(FIELDS.map((k) => [k, String(editing?.[k] ?? "")])) as Record<Field, string>
  const [values, setValues] = useState(blank)
  const [rows, setRows] = useState<SecretRow[]>(() => (editing?.secrets ?? []).map((x) => toRow(x.key, x.ref)))
  const [invalid, setInvalid] = useState<Invalid | null>(null)
  const form = useRef<HTMLFormElement>(null)

  const set = (k: Field, v: string) => {
    setValues((o) => ({ ...o, [k]: v }))
    setInvalid(null)
  }
  const setRow = (id: number, patch: Partial<SecretRow>) => {
    setRows((rs) => rs.map((r) => (r.id === id ? { ...r, ...patch } : r)))
    setInvalid(null)
  }

  function submit(ev: FormEvent) {
    ev.preventDefault()
    const trimmed = Object.fromEntries(FIELDS.map((k) => [k, values[k].trim()])) as Record<Field, string>
    let res = checkTarget(s.deployRules, trimmed, rows)
    if ("target" in res && !editing && s.deploy.some((d) => d.name === trimmed.name)) {
      res = { field: "name", msg: `${trimmed.name} already exists. Use Edit on its row to change it.` }
    }
    if ("msg" in res) {
      setInvalid(res)
      form.current?.querySelector<HTMLElement>(`[name="${res.field}"]`)?.focus()
      return
    }
    onClose()
    run("deploy-save", null, { target: res.target })
  }

  const field = (k: Field, label: string, props: Record<string, unknown> = {}, wide = false) => (
    <div className={wide ? "col-span-2 flex flex-col gap-1.5" : "flex flex-col gap-1.5"}>
      <Label htmlFor={`target-${k}`}>{label}</Label>
      <Input
        id={`target-${k}`}
        name={k}
        value={values[k]}
        onChange={(e) => set(k, e.target.value)}
        aria-invalid={invalid?.field === k || undefined}
        autoComplete="off"
        spellCheck={false}
        {...props}
      />
    </div>
  )

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-xl" aria-describedby="target-desc">
        <form id="target-form" ref={form} noValidate onSubmit={submit} className="flex flex-col gap-5">
          <DialogHeader>
            <DialogTitle id="target-title">{editing ? `Edit ${editing.name}` : "Add deploy target"}</DialogTitle>
            <DialogDescription id="target-desc">Store where things deploy and where each secret lives. Never the secrets themselves.</DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-2 gap-3">
            {field("name", "Name", { required: true, placeholder: "my-site", readOnly: Boolean(editing), autoFocus: !editing })}
            {field("kind", "Kind", { placeholder: "vps, static, container", autoFocus: Boolean(editing) })}
            {field("host", "Host", { placeholder: "example.com" })}
            {field("user", "User", { placeholder: "deploy" })}
            {field("port", "Port", { placeholder: "22", inputMode: "numeric" })}
            {field("url", "URL", { placeholder: "https://example.com" }, true)}
            <div className="col-span-2 flex flex-col gap-1.5">
              <Label htmlFor="target-notes">Notes</Label>
              <textarea
                id="target-notes"
                name="notes"
                rows={2}
                value={values.notes}
                onChange={(e) => set("notes", e.target.value)}
                aria-invalid={invalid?.field === "notes" || undefined}
                placeholder="How deploys work here, for your agents"
                className="min-h-16 w-full rounded-lg border border-input bg-transparent px-2.5 py-1.5 text-sm outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 aria-invalid:border-destructive dark:bg-input/30"
              />
            </div>
          </div>

          <fieldset className="flex flex-col gap-2">
            <legend className="text-sm font-medium">Secrets</legend>
            <p className="text-xs text-muted-foreground">Say where each secret lives. Type a name or path, never the secret itself.</p>
            {rows.length > 0 && (
              <ul id="secret-rows" className="flex flex-col gap-2">
                {rows.map((r) => (
                  <li key={r.id} className="grid grid-cols-[1fr_9rem_1.3fr_auto] gap-2">
                    <Input
                      name={`secret-key-${r.id}`}
                      aria-label="Secret name"
                      placeholder="SSH_KEY"
                      autoComplete="off"
                      spellCheck={false}
                      value={r.key}
                      aria-invalid={invalid?.field === `secret-key-${r.id}` || undefined}
                      onChange={(e) => setRow(r.id, { key: e.target.value })}
                    />
                    <NativeSelect aria-label="Where it lives" value={r.source} onChange={(e) => setRow(r.id, { source: e.target.value })}>
                      {KINDS.map((x) => (
                        <NativeSelectOption key={x} value={x}>
                          {WORDS.secret[x].label}
                        </NativeSelectOption>
                      ))}
                    </NativeSelect>
                    <Input
                      name={`secret-value-${r.id}`}
                      aria-label="Name or path"
                      placeholder={WORDS.secret[r.source as SecretKind].placeholder}
                      autoComplete="off"
                      spellCheck={false}
                      value={r.value}
                      aria-invalid={invalid?.field === `secret-value-${r.id}` || undefined}
                      onChange={(e) => setRow(r.id, { value: e.target.value })}
                    />
                    <Button type="button" variant="ghost" size="icon" aria-label="Remove this secret" onClick={() => setRows((rs) => rs.filter((x) => x.id !== r.id))}>
                      <X />
                    </Button>
                  </li>
                ))}
              </ul>
            )}
            <Button type="button" id="secret-add" variant="outline" size="sm" className="self-start" onClick={() => setRows((rs) => [...rs, toRow()])}>
              <Plus /> Add a secret
            </Button>
          </fieldset>

          {invalid && (
            <p id="target-error" role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {invalid.msg}
            </p>
          )}
          <p className="text-xs text-muted-foreground">
            The first time you save a target, hashstack also adds one line to your personal rules so agents know where targets live, and refreshes your rule files.
          </p>
          <DialogFooter>
            <Button type="button" id="target-cancel" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit">Save target</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

const where = (d: Target) =>
  [d.host ? `${d.user ? `${d.user}@` : ""}${d.host}${d.port ? `:${d.port}` : ""}` : null, d.url].filter(Boolean).join(", ") || "not set"

export function DeployPanel({ s }: { s: State }) {
  const { run, confirm, running } = usePanel()
  const [dialog, setDialog] = useState<{ editing: Target | null; key: number } | null>(null)
  const open = (editing: Target | null = null) => setDialog({ editing, key: Date.now() })

  async function remove(d: Target) {
    const ok = await confirm({
      title: `Remove ${d.name}?`,
      body: `Removes ${d.name} from your deploy targets. The secrets themselves are untouched; only the references go.`,
      ok: "Remove",
      destructive: true,
    })
    if (ok != null) run("deploy-remove", d.name)
  }

  return (
    <>
      <PanelHead
        title="Deploy targets"
        hint="Where your projects deploy, and where each secret lives. This stores references, such as an environment variable's name or a key file's path, never the secrets themselves."
        action={
          <Button id="deploy-add" onClick={() => open()} disabled={running}>
            <Plus /> Add target
          </Button>
        }
      />
      <div id="deploy">
        {s.deploy.length ? (
          <div className="overflow-hidden rounded-xl border border-border bg-card">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-4">Target</TableHead>
                  <TableHead>Where</TableHead>
                  <TableHead>Secrets come from</TableHead>
                  <TableHead className="pr-4">
                    <span className="sr-only">Actions</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {s.deploy.map((d) => (
                  <TableRow key={d.name}>
                    <TableCell className="pl-4">
                      <code className="font-mono">{d.name}</code>
                      {d.kind && <span className="text-muted-foreground"> {d.kind}</span>}
                    </TableCell>
                    <TableCell className="whitespace-normal">{where(d)}</TableCell>
                    <TableCell className="whitespace-normal text-muted-foreground">
                      {d.secrets.length ? d.secrets.map((x) => `${x.key} (${secretLabel(x.ref)})`).join(", ") : "none"}
                    </TableCell>
                    <TableCell className="pr-4 text-right">
                      <Button variant="ghost" size="icon-sm" aria-label={`Edit ${d.name}`} title="Edit" onClick={() => open(d)}>
                        <Pencil />
                      </Button>
                      <Button variant="ghost" size="icon-sm" aria-label={`Remove ${d.name}`} title="Remove" onClick={() => remove(d)}>
                        <Trash2 />
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        ) : (
          <Empty>No deploy targets yet. Add one so your agents stop asking where things deploy.</Empty>
        )}
      </div>
      {dialog && <TargetDialog key={dialog.key} s={s} editing={dialog.editing} open onClose={() => setDialog(null)} />}
    </>
  )
}
