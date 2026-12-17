// Light or dark: the system's setting until the theme button picks one, which
// is remembered. shadcn themes by a .dark class on <html>.
import { useSyncExternalStore } from "react"

export type Theme = "light" | "dark"
const KEY = "hashstack.theme"
const system = window.matchMedia("(prefers-color-scheme: dark)")
const listeners = new Set<() => void>()

function stored(): Theme | null {
  try {
    const t = localStorage.getItem(KEY)
    return t === "light" || t === "dark" ? t : null
  } catch {
    return null // storage refused (private window): follow the system
  }
}
let picked = stored()
let theme: Theme = "light"
function apply() {
  theme = picked ?? (system.matches ? "dark" : "light")
  document.documentElement.classList.toggle("dark", theme === "dark")
  for (const l of listeners) l()
}

/** Call once before the first render, so the page never flashes the other theme. */
export function startTheme() {
  apply()
  system.addEventListener("change", apply)
}

export function setTheme(t: Theme) {
  picked = t
  try {
    localStorage.setItem(KEY, t)
  } catch {
    // Not remembered; it still applies to this page.
  }
  apply()
}

export const useTheme = () =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => theme,
  )
