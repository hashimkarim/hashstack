// Stands in for react-remove-scroll, which Radix modals use to lock page scroll.
// The real one injects a <style> tag, and the panel's CSP (style-src 'self') refuses
// inline styles. This locks scroll through the CSSOM instead, which the CSP allows.
// Radix always renders it `as={Slot}`; focus trapping and outside clicks are handled
// elsewhere in Radix and are unaffected.
import { useEffect, type ComponentType, type ReactNode, type Ref } from "react"

let locks = 0
let saved = ""

type Props = {
  as?: ComponentType<{ ref?: Ref<unknown>; children?: ReactNode }>
  enabled?: boolean
  children?: ReactNode
  ref?: Ref<unknown>
  [prop: string]: unknown
}

export function RemoveScroll({ as: As, enabled = true, children, ref, allowPinchZoom: _p, shards: _s, ...rest }: Props) {
  useEffect(() => {
    if (!enabled) return
    if (locks++ === 0) {
      saved = document.documentElement.style.overflow
      document.documentElement.style.overflow = "hidden"
    }
    return () => {
      if (--locks === 0) document.documentElement.style.overflow = saved
    }
  }, [enabled])
  if (!As) return <div ref={ref as Ref<HTMLDivElement>} {...rest}>{children}</div>
  return <As ref={ref} {...rest}>{children}</As>
}
