// A category's choices side by side (`compare <category> --json`), as an
// optional dialog: to read, not to choose. The choosing is in the list behind it.
import { useEffect, useState, type ReactNode } from "react"
import { Need } from "@/components/category"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import { Skeleton } from "@/components/ui/skeleton"
import { compare } from "@/lib/hashstack"
import type { Category, Compared, NeedResult } from "../../../src/contract.ts"
import { WORDS } from "../../../src/words.ts"

const W = WORDS.category

function Table({ c, compared, needs }: { c: Category; compared: Compared; needs: NeedResult[] | undefined }) {
  const quiet = (text: string) => <span className="text-muted-foreground">{text}</span>
  const rows: [string, (p: Compared["presets"][number]) => ReactNode][] = [
    [W.gives, (p) => c.presets.find((x) => x.id === p.id)?.about],
    [
      W.skills,
      (p) => (
        <ul>
          {[...p.skills.map((x) => x.name), ...p.manual].map((name) => (
            <li key={name} className="font-mono text-xs leading-[1.8] wrap-anywhere">
              {name}
            </li>
          ))}
        </ul>
      ),
    ],
    [WORDS.details.tokens, (p) => (p.tokens ? WORDS.figure.tokens(p.tokens.value, p.tokens.exact) : quiet(W.notKnown))],
    [W.needs, (p) => (p.requires.length ? <div className="flex flex-col gap-1.5">{p.requires.map((r) => <Need key={r.label} of={r} needs={needs} />)}</div> : quiet(W.nothingExtra))],
    [WORDS.details.licence, (p) => [...new Set(p.skills.map((x) => x.licence))].join(", ")],
    [W.tested, (p) => p.check?.date],
    [W.notes, (p) => p.check && quiet(p.check.note)],
  ]
  return (
    <table id="compare-table" className="w-full border-collapse text-left text-[13px]">
      <thead>
        <tr>
          <td className="sticky left-0 z-10 bg-popover max-[760px]:static" />
          {compared.presets.map((p) => (
            <th key={p.id} scope="col" className="min-w-[200px] px-4 py-3 align-top font-semibold">
              {p.title}
              {p.recommended && <span className="mt-0.5 block font-medium text-ok">{W.recommended}</span>}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map(([label, cell]) => (
          <tr key={label} className="border-t border-border">
            <th scope="row" className="sticky left-0 z-10 w-36 min-w-28 bg-popover pr-4 pl-5 py-3 align-top font-medium text-muted-foreground max-[760px]:static">
              {label}
            </th>
            {compared.presets.map((p) => (
              <td key={p.id} className="px-4 py-3 align-top">
                {cell(p)}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  )
}

export function CompareDialog({ c, needs, open, onOpenChange }: { c: Category; needs: NeedResult[] | undefined; open: boolean; onOpenChange: (open: boolean) => void }) {
  const [compared, setCompared] = useState<Compared | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    if (!open) return
    let stale = false
    compare(c.id).then(
      (x) => !stale && (setCompared(x), setError(null)),
      (e: Error) => !stale && setError(e.message),
    )
    return () => {
      stale = true
    }
  }, [open, c])
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent id="compare" aria-describedby={undefined} showCloseButton={false} className="flex max-h-[88svh] flex-col gap-0 overflow-hidden p-0 text-[14.5px] leading-[1.55] sm:max-w-[min(1120px,calc(100%-2rem))]">
        <DialogTitle className="border-b border-border px-5 py-4 text-base leading-normal font-semibold">{WORDS.figure.compareTitle(c.title)}</DialogTitle>
        <div tabIndex={0} className="min-h-0 flex-1 overflow-auto outline-none">
          {error ? (
            <p role="alert" className="px-5 py-4 text-destructive">
              {error}
            </p>
          ) : compared ? (
            <Table c={c} compared={compared} needs={needs} />
          ) : (
            <Skeleton className="m-5 h-60" />
          )}
        </div>
        <div className="flex justify-end border-t border-border px-5 py-3">
          <Button id="compare-close" variant="ghost" className="-mr-2.5" onClick={() => onOpenChange(false)}>
            {WORDS.details.close}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
