// Deploy targets: where projects deploy and where each secret lives. A secret
// is only ever a reference: the form checks every field with the CLI's own
// rules (`status.deployRules`) before anything leaves the page, and what it
// says about a refused field never repeats the value. Saving and removing
// show their steps first.
import { useRef, useState, type FormEvent } from "react"
import { Plus, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import { Block, List, Page, Problem, Row } from "@/components/page"
import { usePanel, useRead } from "@/lib/panel"
import type { DeployShown, State, Target } from "../../../src/contract.ts"
import { secretLabel, WORDS, type SecretKind } from "../../../src/words.ts"

const W = WORDS.deploy
const KINDS = Object.keys(WORDS.secret) as SecretKind[]
/** Every field of a target but its secrets: Save replaces the whole target, so each has an input. */
const FIELDS = ["name", "kind", "host", "user", "port", "url", "notes"] as const
type Field = (typeof FIELDS)[number]
type Values = Record<Field, string>
/** One secret in the form: its name, the kind of place, and the name or path there. */
type SecretRow = { id: number; key: string; kind: SecretKind; at: string }
/** A refused field, by its input's `name`. */
type Invalid = { field: string; message: string }

let lastId = 0
const rowOf = (key = "", ref = ""): SecretRow => {
  const kind = KINDS.find((k) => ref.startsWith(`${k}:`))
  return { id: ++lastId, key, kind: kind ?? "env", at: kind ? ref.slice(kind.length + 1) : "" }
}

/** What the page sends to save a target, or the first field the CLI's rules refuse. The server checks it all again. */
function check(rules: State["deployRules"], v: Values, rows: SecretRow[], taken: string[]): Invalid | { target: Values & { secrets: { key: string; ref: string }[] } } {
  const looksSecret = new RegExp(rules.looksSecret)
  const secretField = FIELDS.find((f) => looksSecret.test(v[f]))
  if (secretField) return { field: secretField, message: W.looksSecret }
  if (!new RegExp(rules.name).test(v.name)) return { field: "name", message: W.badName }
  if (taken.includes(v.name)) return { field: "name", message: W.taken }
  if (v.port && !(/^\d+$/.test(v.port) && +v.port >= 1 && +v.port <= 65535)) return { field: "port", message: W.badPort }
  if (URL.canParse(v.url) && new URL(v.url).password) return { field: "url", message: W.urlPassword }
  const secrets: { key: string; ref: string }[] = []
  for (const row of rows) {
    const key = row.key.trim()
    const ref = `${row.kind}:${row.at.trim()}`
    if (!key && !row.at.trim()) continue
    if (looksSecret.test(key) || !new RegExp(rules.secretKey).test(key)) return { field: `secret-name-${row.id}`, message: W.badSecretName }
    if (secrets.some((x) => x.key === key)) return { field: `secret-name-${row.id}`, message: W.sameSecretName }
    if (looksSecret.test(ref) || !rules.refs.some((x) => new RegExp(x.pattern).test(ref))) return { field: `secret-at-${row.id}`, message: W.badSecretAt }
    secrets.push({ key, ref })
  }
  return { target: { ...v, secrets } }
}

function TargetForm({ s, editing, close }: { s: State; editing: Target | null; close: () => void }) {
  const { act, running } = usePanel()
  const [values, setValues] = useState(() => Object.fromEntries(FIELDS.map((f) => [f, String(editing?.[f] ?? "")])) as Values)
  const [rows, setRows] = useState(() => (editing?.secrets ?? []).map((x) => rowOf(x.key, x.ref)))
  const [invalid, setInvalid] = useState<Invalid | null>(null)
  const form = useRef<HTMLFormElement>(null)

  const set = (f: Field, value: string) => (setInvalid(null), setValues((v) => ({ ...v, [f]: value })))
  const setRow = (id: number, patch: Partial<SecretRow>) => (setInvalid(null), setRows((all) => all.map((r) => (r.id === id ? { ...r, ...patch } : r))))
  const submit = (e: FormEvent) => {
    e.preventDefault()
    const trimmed = Object.fromEntries(FIELDS.map((f) => [f, values[f].trim()])) as Values
    const checked = check(s.deployRules, trimmed, rows, editing ? [] : s.deploy.map((d) => d.name))
    if ("field" in checked) {
      setInvalid(checked)
      form.current?.querySelector<HTMLElement>(`[name="${checked.field}"]`)?.focus()
      return
    }
    // The form stays under the confirm, so a Cancel or a refusal loses nothing typed.
    act({ action: "deploy-save", target: checked.target }, { ok: W.save, failed: (message) => setInvalid({ field: "", message }), confirmed: close })
  }

  /** What every input here shares: no autofill, no spelling service, and the mark of a refused field. */
  const input = (name: string) => ({
    name,
    autoComplete: "off",
    spellCheck: false,
    "aria-invalid": invalid?.field === name || undefined,
    "aria-describedby": invalid?.field === name ? "target-error" : undefined,
  })
  const field = (f: Exclude<Field, "notes">, props: React.ComponentProps<typeof Input> = {}) => (
    <div className="flex min-w-0 flex-col gap-1.5">
      <Label htmlFor={`target-${f}`}>{W[f]}</Label>
      <Input id={`target-${f}`} value={values[f]} onChange={(e) => set(f, e.target.value)} {...input(f)} {...props} className="read-only:text-muted-foreground" />
    </div>
  )
  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent id="target-dialog" showCloseButton={false} className="flex max-h-[90svh] flex-col gap-0 overflow-hidden p-0 text-[14.5px] max-[440px]:max-w-[calc(100%-1rem)] sm:max-w-[600px]">
        <form ref={form} noValidate onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
          <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-5 pt-[18px] pb-5">
            <DialogHeader className="gap-1.5 text-left">
              <DialogTitle className="text-base font-semibold">{editing ? `${W.edit} ${editing.name}` : W.add}</DialogTitle>
              <DialogDescription className="text-[13.5px]">{W.formNote}</DialogDescription>
            </DialogHeader>
            <div className="grid grid-cols-2 gap-x-3 gap-y-3.5 max-[440px]:grid-cols-1">
              {field("name", { placeholder: "my-site", readOnly: Boolean(editing), autoFocus: !editing })}
              {field("kind", { placeholder: W.kindHint, autoFocus: Boolean(editing) })}
              {field("host", { placeholder: "example.com" })}
              {field("user", { placeholder: "deploy" })}
              {field("port", { placeholder: "22", inputMode: "numeric" })}
              {field("url", { placeholder: "https://example.com" })}
              {/* Notes may hold several lines, which a one-line input would drop. */}
              <div className="col-span-full flex min-w-0 flex-col gap-1.5">
                <Label htmlFor="target-notes">{W.notes}</Label>
                <textarea
                  id="target-notes"
                  rows={2}
                  value={values.notes}
                  onChange={(e) => set("notes", e.target.value)}
                  placeholder={W.notesHint}
                  className="min-h-16 w-full rounded-lg border border-input bg-transparent px-2.5 py-1.5 text-base outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 aria-invalid:border-destructive md:text-sm dark:bg-input/30"
                  {...input("notes")}
                />
              </div>
            </div>
            <fieldset className="flex min-w-0 flex-col gap-2.5">
              <legend className="mb-1 text-sm font-medium">{W.secrets}</legend>
              <p className="text-[13px] text-muted-foreground">{W.secretsNote}</p>
              {rows.map((r) => (
                <div
                  key={r.id}
                  data-secret
                  className="grid grid-cols-[minmax(0,1fr)_9rem_minmax(0,1.3fr)_auto] gap-2 max-[560px]:grid-cols-[minmax(0,1fr)_auto] max-[560px]:rounded-lg max-[560px]:border max-[560px]:border-border max-[560px]:p-2.5"
                >
                  <Input aria-label={W.secretName} placeholder="SSH_KEY" value={r.key} onChange={(e) => setRow(r.id, { key: e.target.value })} {...input(`secret-name-${r.id}`)} />
                  <NativeSelect aria-label={W.secretWhere} className="w-full max-[560px]:order-1 max-[560px]:col-span-full" value={r.kind} onChange={(e) => setRow(r.id, { kind: e.target.value as SecretKind })}>
                    {KINDS.map((k) => (
                      <NativeSelectOption key={k} value={k}>
                        {WORDS.secret[k].label}
                      </NativeSelectOption>
                    ))}
                  </NativeSelect>
                  <Input
                    aria-label={W.secretAt}
                    className="max-[560px]:order-2 max-[560px]:col-span-full"
                    placeholder={WORDS.secret[r.kind].placeholder}
                    value={r.at}
                    onChange={(e) => setRow(r.id, { at: e.target.value })}
                    {...input(`secret-at-${r.id}`)}
                  />
                  <Button type="button" variant="ghost" size="icon" aria-label={W.removeSecret} onClick={() => (setInvalid(null), setRows((all) => all.filter((x) => x.id !== r.id)))}>
                    <X />
                  </Button>
                </div>
              ))}
              <Button type="button" id="secret-add" variant="outline" size="sm" className="self-start" onClick={() => setRows((all) => [...all, rowOf()])}>
                <Plus /> {W.addSecret}
              </Button>
            </fieldset>
            {s.deploy.length === 0 && <p className="text-[13px] text-muted-foreground">{W.pointer}</p>}
          </div>
          {/* Beside the buttons, so it shows wherever the form is scrolled. */}
          {invalid && (
            <div id="target-error" className="border-t border-border px-5">
              <Problem text={invalid.message} />
            </div>
          )}
          <DialogFooter className="mx-0 mb-0 flex-row justify-end gap-2 rounded-none border-t border-border bg-transparent px-5 py-3">
            <Button type="button" id="target-cancel" variant="ghost" onClick={close}>
              {WORDS.ui.cancel}
            </Button>
            <Button type="submit" id="target-save" disabled={running}>
              {W.save}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/** A target as agents read it, as plain text. */
function AsRead({ name }: { name: string }) {
  const { data, error } = useRead<DeployShown>(`/api/deploy?name=${encodeURIComponent(name)}`)
  return (
    <>
      {error && (
        <div className="px-5 max-[440px]:px-4">
          <Problem text={error} />
        </div>
      )}
      {data && (
        <pre id={`target-text-${name}`} tabIndex={0} className="max-h-[60svh] overflow-y-auto rounded-b-lg border-t border-border bg-background px-5 py-4 font-mono text-[12.5px] leading-[1.6] whitespace-pre-wrap wrap-anywhere max-[440px]:px-4">
          {data.text}
        </pre>
      )}
    </>
  )
}

function TargetRow({ d, edit, remove }: { d: Target; edit: () => void; remove: () => void }) {
  const { running } = usePanel()
  const [open, setOpen] = useState(false)
  const ssh = d.host && `${d.user ? `${d.user}@` : ""}${d.host}${d.port ? `:${d.port}` : ""}`
  const button = (label: string, onClick: () => void, more: React.ComponentProps<typeof Button> = {}) => (
    <Button variant="ghost" size="sm" aria-label={`${label} ${d.name}`} onClick={onClick} {...more}>
      {label}
    </Button>
  )
  return (
    <Row
      data-target={d.name}
      name={d.name}
      sub={
        <>
          <span className="flex flex-wrap gap-x-3">
            {d.kind && <span>{d.kind}</span>}
            {ssh && <code>{ssh}</code>}
            {d.url && <code>{d.url}</code>}
            {!ssh && !d.url && <span>{W.noAddress}</span>}
          </span>
          {d.secrets.length > 0 && (
            <span className="block">
              {W.secrets}: {d.secrets.map((x) => `${x.key} (${secretLabel(x.ref)})`).join(", ")}
            </span>
          )}
        </>
      }
      action={
        <div className="-mr-2.5 flex max-[440px]:mr-0 max-[440px]:-ml-2.5">
          {button(open ? WORDS.agents.hide : WORDS.agents.read, () => setOpen(!open), { "aria-expanded": open })}
          {button(W.edit, edit, { disabled: running })}
          {button(WORDS.details.remove, remove, { disabled: running })}
        </div>
      }
      below={open && <AsRead name={d.name} />}
    />
  )
}

export function DeployPage({ s }: { s: State }) {
  const { act, running } = usePanel()
  const [form, setForm] = useState<{ editing: Target | null } | null>(null)
  const [refused, setRefused] = useState<string | null>(null)
  return (
    <Page
      route="deploy"
      title={WORDS.page.deploy}
      lede={W.lede}
      action={
        <Button id="deploy-add" variant="outline" disabled={running} onClick={() => setForm({ editing: null })}>
          {W.add}
        </Button>
      }
    >
      {refused && <Problem text={refused} />}
      <List id="deploy-list">
        {s.deploy.map((d) => (
          <TargetRow
            key={d.name}
            d={d}
            edit={() => setForm({ editing: d })}
            remove={() => (setRefused(null), act({ action: "deploy-remove", name: d.name }, { ok: WORDS.details.remove, body: W.removeNote, failed: setRefused }))}
          />
        ))}
        {s.deploy.length === 0 && <Row name={W.none} />}
      </List>
      <Block id="secrets-go" title={W.secretsGo}>
        <p className="max-w-[68ch] text-[13.5px] text-muted-foreground">{W.secretsGoNote}</p>
      </Block>
      {form && <TargetForm s={s} editing={form.editing} close={() => setForm(null)} />}
    </Page>
  )
}
