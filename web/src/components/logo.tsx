// Agent logos come live from provider-icons (latest 1.x: IDs and asset paths are
// stable within a major), so new artwork shows up without a hashstack release.
// Images only: the CSP lets nothing else load from the CDN.
import { useState } from "react"
import { cn } from "@/lib/utils"

const ICON_CDN = "https://cdn.jsdelivr.net/npm/@agenticdriver/provider-icons@1/assets/"
const PROVIDER_ICON: Record<string, string> = {
  claude: "claudecode", codex: "codex", agy: "antigravity", gemini: "geminicli", grok: "grok", copilot: "githubcopilot",
  opencode: "opencode", amp: "amp", qwen: "qwen", droid: "factory", kilo: "kilo", goose: "goose", cursor: "cursor",
}
// Lettered tiles, shown when a logo can't load (offline, or no mark yet).
const TILES: Record<string, [string, string]> = {
  claude: ["Cl", "#d97757"], codex: ["Cx", "#10a37f"], agy: ["Ag", "#4f7df3"], gemini: ["Ge", "#8e6cf0"],
  grok: ["Gk", "#52525b"], copilot: ["Co", "#2f81f7"], opencode: ["Oc", "#3f3f46"], amp: ["Am", "#e5484d"],
  qwen: ["Qw", "#6d5dfc"], droid: ["Dr", "#f97316"], kilo: ["Ki", "#14b8a6"], goose: ["Go", "#a16207"], cursor: ["Cu", "#27272a"],
}
type Style = "color" | "mono" | "none"
const learned = new Map<string, Style>() // provider id -> what loaded last time

const SIZES = { xs: "size-5 rounded-[5px] text-[9px]", sm: "size-7 rounded-md text-[10px]", md: "size-9 rounded-lg text-xs" }

export function Logo({ id, size = "md" }: { id: string; size?: keyof typeof SIZES }) {
  const pid = PROVIDER_ICON[id]
  const [style, setStyle] = useState<Style>(pid ? (learned.get(pid) ?? "color") : "none")
  const [loaded, setLoaded] = useState(false)
  const box = cn("inline-flex shrink-0 items-center justify-center overflow-hidden", SIZES[size])

  if (!pid || style === "none") {
    const [text, bg] = TILES[id] ?? [id.slice(0, 2), "#52525b"]
    return (
      <span aria-hidden="true" className={cn(box, "font-semibold text-white")} style={{ background: bg }}>
        {text}
      </span>
    )
  }
  return (
    <span aria-hidden="true" className={cn(box, "border border-border bg-white dark:bg-secondary")}>
      <img
        key={style}
        alt=""
        decoding="async"
        src={`${ICON_CDN}${pid}${style === "color" ? "-color" : ""}.svg`}
        // Hidden until loaded, so a missing variant never flashes a broken-image glyph.
        className={cn("size-[64%] object-contain", !loaded && "invisible", style === "mono" && "dark:invert")}
        onLoad={() => {
          setLoaded(true)
          learned.set(pid, style)
        }}
        onError={() => {
          // Colour artwork first; marks without it have only the monochrome file.
          const next = style === "color" ? "mono" : "none"
          if (next === "none") learned.set(pid, "none")
          setLoaded(false)
          setStyle(next)
        }}
      />
    </span>
  )
}
