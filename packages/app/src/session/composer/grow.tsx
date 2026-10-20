import { createEffect, createMemo, createSignal, on, Show, type JSX } from "solid-js"
import { frameLoop, prefersReducedMotion, Spring } from "@opencode/ui/motion"
import { composerSpring } from "./morph"

const grid = (value: number) => Math.round(value * 64) / 64

/**
 * Mounts its children when `when` turns true and grows them in; when it turns false they close and unmount. Present on
 * mount, they rest unless `appear` asks for an entrance.
 */
export function Grow(props: {
  when: boolean
  appear?: boolean
  fade?: boolean
  skirt?: number
  class?: string
  ref?: (el: HTMLDivElement) => void
  onClosed?: () => void
  children: JSX.Element
}) {
  const [present, setPresent] = createSignal(props.when)
  let el: HTMLDivElement | undefined
  let entering = !!props.appear

  createEffect(
    on(
      // Memoized, so a source that recomputes to the same value does not restart the motion.
      createMemo(() => props.when),
      (when) => {
        if (when && !present()) {
          entering = true

          return setPresent(true)
        }

        if (!el) return
        grow(el, when, {
          fade: props.fade,
          skirt: props.skirt,
          done: () => {
            setPresent(false)
            props.onClosed?.()
          },
        })
      },
      { defer: true },
    ),
  )

  return (
    <Show when={present()}>
      <div
        ref={(element) => {
          el = element
          props.ref?.(element)

          if (entering) grow(element, true, { fade: props.fade, skirt: props.skirt })
        }}
        class={props.class}
      >
        {props.children}
      </div>
    </Show>
  )
}

const growing = new WeakMap<HTMLElement, { spring: Spring; open: boolean; done?: () => void }>()

/**
 * Springs `el`'s height open to its one child's margin box or closed to zero, from wherever it is, keeping velocity
 * when it reverses. With `fade`, what it holds enters and leaves in place (opacity and a little blur) under a soft
 * bottom edge; without, it slides out from behind what is below it, sharp. `done` runs once it has closed. Reduced
 * motion keeps only a short fade.
 */
function grow(el: HTMLElement, open: boolean, options: { fade?: boolean; skirt?: number; done?: () => void } = {}) {
  const current = growing.get(el)

  if (prefersReducedMotion() && !current) {
    const fade = el.animate([{ opacity: open ? 0 : 1 }, { opacity: open ? 1 : 0 }], { duration: 180, fill: "forwards" })
    void fade.finished.then(
      () => {
        fade.cancel()
        finish(el, open, options.done)
      },
      () => undefined,
    )

    return
  }

  if (current) {
    current.open = open
    current.done = options.done

    return
  }

  const state = {
    spring: Spring.fromDuration(open ? 0 : el.getBoundingClientRect().height, composerSpring()),
    open,
    done: options.done,
  }

  growing.set(el, state)
  el.style.overflow = "clip"
  // A skirt tucked under the card below stays drawn; past it, the content is hidden behind that card.
  if (options.skirt) el.style.overflowClipMargin = `${options.skirt}px`
  el.style.height = `${state.spring.value}px`
  if (options.fade) el.style.maskImage = "linear-gradient(to bottom, #000 calc(100% - 8px), transparent)"
  let full = 0

  frameLoop.addMeasured(
    () => {
      full = natural(el)
    },
    (dt) => {
      const size = state.open ? full : 0

      if (prefersReducedMotion()) state.spring.snap(size)
      state.spring.set(size).step(dt)

      if (state.spring.resting) {
        growing.delete(el)
        finish(el, state.open, state.done)

        return false
      }

      const value = grid(Math.max(0, state.spring.value))
      el.style.height = `${value}px`

      if (!options.fade) return true
      const progress = Math.min(1, value / Math.max(1, full))
      el.style.opacity = `${Math.min(1, Math.max(0, progress * 1.5 - 0.5))}`
      el.style.filter = `blur(${((1 - progress) * 4).toFixed(2)}px)`

      return true
    },
  )
}

function natural(el: HTMLElement) {
  const child = el.firstElementChild

  if (!(child instanceof HTMLElement)) return 0
  const style = getComputedStyle(child)

  return child.offsetHeight + parseFloat(style.marginTop) + parseFloat(style.marginBottom)
}

function finish(el: HTMLElement, open: boolean, done?: () => void) {
  ;["height", "overflow", "overflow-clip-margin", "opacity", "filter", "mask-image"].forEach((prop) =>
    el.style.removeProperty(prop),
  )

  if (!open) done?.()
}
