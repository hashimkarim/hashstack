// The parts mockup C2's list pages share (Agents and rules, Updates, Health
// check): a title row with the page's one action, and a bordered list whose
// rows hold a name, a line or two under it, and what can be done.
import type { ReactNode } from "react"
import { cn } from "@/lib/utils"

/** A page by its route: `#page-<route>`, its title, a lede and an action beside them. */
export function Page({ route, title, lede, action, children }: { route: string; title: string; lede: ReactNode; action?: ReactNode; children: ReactNode }) {
  return (
    <section id={`page-${route}`} aria-labelledby="page-title" className="max-w-[980px]">
      <header className="mb-7 flex items-start justify-between gap-6 max-[760px]:mb-5 max-[760px]:flex-col max-[760px]:gap-3">
        <div>
          <h1 id="page-title" className="text-2xl leading-tight font-semibold">
            {title}
          </h1>
          <p className="mt-1.5 max-w-[68ch] text-muted-foreground">{lede}</p>
        </div>
        {action && <div className="flex-none">{action}</div>}
      </header>
      {children}
    </section>
  )
}

export function Block({ id, title, action, children }: { id: string; title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="mt-8">
      <div className="mb-2.5 flex items-center justify-between gap-3">
        <h2 id={`${id}-title`} className="text-base font-semibold">
          {title}
        </h2>
        {action}
      </div>
      {children}
    </section>
  )
}

export const List = ({ id, children }: { id?: string; children: ReactNode }) => (
  <ul id={id} className="rounded-lg border border-border bg-card">
    {children}
  </ul>
)

/** One row; `below` spans the whole row under it. */
export function Row({ lead, name, sub, action, below, ...data }: { lead?: ReactNode; name: ReactNode; sub?: ReactNode; action?: ReactNode; below?: ReactNode } & Record<`data-${string}`, string>) {
  return (
    <li {...data} className="[&+&]:border-t [&+&]:border-border">
      <div className="flex items-center gap-3 px-5 py-3.5 max-[440px]:flex-wrap max-[440px]:px-4">
        {lead}
        <div className={cn("min-w-0 flex-1", action && "max-[440px]:basis-[60%]")}>
          <div className="font-semibold wrap-anywhere">{name}</div>
          {sub && <div className="mt-0.5 text-[13px] text-muted-foreground wrap-anywhere [&_code]:font-mono [&_code]:text-[12.5px]">{sub}</div>}
        </div>
        {action && <div className="flex-none">{action}</div>}
      </div>
      {below}
    </li>
  )
}

/** Why something couldn't be read or previewed. */
export const Problem = ({ id, text }: { id?: string; text: string }) => (
  <p id={id} role="alert" className="my-3 text-[13px] text-destructive wrap-anywhere">
    {text}
  </p>
)
