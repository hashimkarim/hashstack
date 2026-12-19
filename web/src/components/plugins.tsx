// Claude plugins: every plugin Claude Code has, as `plugin list --json` lists
// it, with one switch each and Update. What a plugin's skills cost, and
// whether one loads a skill twice, comes from `health`, so it fills in after
// the list. A switch goes to Unsaved changes; Update asks first and runs.
import { useState } from "react"
import { Button } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"
import { List, Page, Problem, Row } from "@/components/page"
import { plural } from "@/lib/hashstack"
import { useHealth, usePanel, useRead } from "@/lib/panel"
import { isUnsaved, unsaved, useUnsaved } from "@/lib/unsaved"
import type { Health, Intent, PluginListed } from "../../../src/contract.ts"
import { WORDS } from "../../../src/words.ts"

const W = WORDS.plugins

function PluginRow({ p, health, failed }: { p: PluginListed; health: Health | null; failed: (message: string | null) => void }) {
  const { act, running } = usePanel()
  const toggle: Intent[] = [{ kind: "plugin", id: p.id, on: p.enabled !== true }]
  const added = isUnsaved(useUnsaved(), toggle)
  const known = p.enabled !== "unknown"
  const on = (p.enabled === true) !== added
  const cost = health?.plugins.state === "ok" ? health.plugins.cost.find((x) => x.plugin === p.id) : undefined
  // The same finding Home shows, while it is on now: its fix is this row's own switch.
  const conflict = p.enabled === true && on ? health?.attention.find((a) => a.key === `pluginConflict:${p.id}`) : undefined
  const at = p.id.indexOf("@")
  const facts = [cost && (cost.skills ? `${plural(cost.skills, WORDS.home.skill)}, ${WORDS.figure.tokens(cost.tokens, true)}` : W.noSkills), `${W.version} ${p.version}`]
  return (
    <Row
      data-plugin={p.id}
      name={
        <code className="font-mono text-sm font-medium">
          {p.id.slice(0, at)}
          <span className="font-normal text-muted-foreground">{p.id.slice(at)}</span>
        </code>
      }
      sub={
        <>
          <span className="block tabular-nums">{facts.filter(Boolean).join(" · ")}</span>
          {conflict && (
            <span className="block text-warn">
              <span className="pr-2">{`${conflict.title}. ${conflict.detail}`}</span>
              {conflict.fix && (
                <Button variant="link" size="sm" className="h-auto p-0 text-[13px]" onClick={() => toggle.forEach(unsaved.add)}>
                  {conflict.fix.label}
                </Button>
              )}
            </span>
          )}
          {/* With Claude silent, the page says why once, over the list. */}
          {known ? p.disableRefused && <span className="block">{`${W.oneByOne} ${p.disableRefused}`}</span> : <span className="block">{W.unknown}</span>}
          {added && <span className="block text-primary">{WORDS.details.added}</span>}
        </>
      }
      action={
        known && (
          <div className="flex items-center gap-2.5 max-[440px]:-ml-2.5">
            <Button
              variant="ghost"
              size="sm"
              disabled={running}
              aria-label={`${WORDS.details.update} ${p.id}`}
              onClick={() => (failed(null), act({ action: "plugin-update", id: p.id }, { ok: WORDS.details.update, failed }))}
            >
              {WORDS.details.update}
            </Button>
            <Switch aria-label={p.id} checked={on} onCheckedChange={() => (added ? unsaved.undo(toggle) : toggle.forEach(unsaved.add))} />
            <span aria-hidden="true" className="w-6 text-[13px] text-muted-foreground">
              {on ? WORDS.switch.on : WORDS.switch.off}
            </span>
          </div>
        )
      }
    />
  )
}

export function PluginsPage() {
  const { data: plugins, error } = useRead<PluginListed[]>("/api/plugins")
  const { health, error: unchecked } = useHealth()
  const [refused, setRefused] = useState<string | null>(null)
  return (
    <Page route="plugins" title={WORDS.page.plugins} lede={W.lede}>
      {refused && <Problem text={refused} />}
      {(error ?? unchecked) && <Problem text={`${WORDS.home.couldntCheck}: ${error ?? unchecked}`} />}
      {health?.plugins.state === "unavailable" && <p className="mb-3 text-[13px] text-warn wrap-anywhere">{health.plugins.reason}</p>}
      {!error && (
        <List id="plugins-list">
          {plugins?.map((p) => (
            <PluginRow key={p.id} p={p} health={health} failed={setRefused} />
          ))}
          {plugins?.length === 0 && <Row name={W.none} />}
          {!plugins && <Row name={WORDS.home.checking} />}
        </List>
      )}
    </Page>
  )
}
