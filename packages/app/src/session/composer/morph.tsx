import { createEffect, createSignal, For, on, onCleanup, untrack, type Accessor, type JSX } from "solid-js"
import { frameLoop, prefersReducedMotion, Spring, type DurationOptions } from "@opencode/ui/motion"
import { motionTuning } from "@opencode/ui/motion-tuning"

const group = "Composer"

export const composerSpring = motionTuning.spring("composer.morph", {
  label: "Morph",
  group,
  shipped: "smooth",
  presets: {
    snappy: { duration: 0.32, bounce: 0 },
    smooth: { duration: 0.4, bounce: 0 },
    calm: { duration: 0.5, bounce: 0 },
  },
})

// Variant: the dock rides the region's top edge and slides out from behind the composer, sharp, instead of morphing
// in place with a blur.
const rise = motionTuning.toggle("composer.morph.rise", {
  label: "Dock rises out of the composer",
  group,
  value: false,
})

const fade = { duration: 0.18, bounce: 0 }

const grid = (value: number) => Math.round(value * 64) / 64

type Face<T> = {
  key: string
  value: Accessor<T>
  set: (value: T) => void
  leaving: Accessor<boolean>
  leave: (leaving: boolean) => void
  presence: Spring
  el?: HTMLDivElement
  height: number
}

/**
 * The composer and the docks that stand in for it (a question, a permission check) as one surface. A new face grows
 * the region to its height on one spring while the old face hands over in place, so the composer transforms into the
 * question card and back instead of swapping. Faces present on mount, or settled within its first moments, rest.
 */
export function ComposerMorph<T extends { key: string }>(props: {
  face: T
  children: (face: Accessor<T>) => JSX.Element
}) {
  const born = performance.now()
  const [faces, setFaces] = createSignal([face(props.face, 1)])
  let root: HTMLDivElement | undefined
  let height: Spring | undefined
  let direction = 1
  let stop: (() => void) | undefined

  createEffect(
    on(
      () => props.face,
      (next) => {
        const list = untrack(faces)
        const current = list.find((item) => !item.leaving())

        if (current?.key === next.key) return current.set(next)

        if (!root || performance.now() - born < 400) return setFaces([face(next, 1)])
        const from = root.getBoundingClientRect().height
        const reduced = prefersReducedMotion()
        const options = reduced ? fade : composerSpring()
        const back = list.find((item) => item.key === next.key)
        const entering = back ?? face(next, 0)

        list.forEach((item) => {
          if (item === entering) return
          item.leave(true)
          // Exits run a fifth shorter than entrances.
          tune(item.presence, { duration: options.duration * 0.8, bounce: options.bounce }).set(0)
        })
        entering.set(next)
        entering.leave(false)
        tune(entering.presence, options).set(1)
        height ??= Spring.fromDuration(from, options)
        tune(height, options)
        root.style.height = `${grid(height.value)}px`
        setFaces(back ? list : [...list, entering])
        stop ??= frameLoop.addMeasured(measure, paint)
      },
      { defer: true },
    ),
  )

  onCleanup(() => stop?.())

  const measure = () => {
    for (const item of untrack(faces)) if (item.el) item.height = item.el.offsetHeight
  }

  const paint = (dt: number) => {
    const list = untrack(faces)
    const entering = list.find((item) => !item.leaving())

    if (!root || !height || !entering) return false
    const reduced = prefersReducedMotion()

    if (height.target !== entering.height) {
      direction = Math.sign(entering.height - height.value) || direction
      height.set(entering.height)
    }

    if (reduced) height.snap(entering.height)
    height.step(dt)
    list.forEach((item) => item.presence.step(dt))

    if (height.resting && list.every((item) => item.presence.resting)) return settle(list)
    const shown = grid(height.value)
    root.style.height = `${shown}px`
    list.forEach((item) => {
      const el = item.el

      if (!el) return
      const progress = item.presence.value
      const hidden = Math.max(0, item.height - shown)
      el.style.opacity = `${Math.min(1, Math.max(0, progress * 1.5 - 0.5))}`

      if (reduced) return

      // What the region does not cover yet fades out under a soft edge that narrows as the height lands.
      const edge = Math.min(24, hidden)

      if (rise()) {
        // Pushed down so its top rides the region's top edge, and fading out past the region's bottom.
        el.style.transform = hidden ? `translateY(${hidden}px)` : ""
        el.style.maskImage = hidden ? `linear-gradient(to top, transparent ${hidden}px, #000 ${hidden + edge}px)` : ""

        return
      }

      // Everything grows together, or shrinks together: the old face swells toward the larger card as it leaves.
      const scale = 1 + (item.leaving() ? 1 : -1) * direction * (1 - progress) * 0.04
      el.style.transform = `scale(${scale})`
      el.style.filter = progress < 1 ? `blur(${((1 - progress) * 4).toFixed(2)}px)` : ""
      el.style.maskImage = hidden ? `linear-gradient(to bottom, transparent ${hidden}px, #000 ${hidden + edge}px)` : ""
    })

    return true
  }

  const settle = (list: Face<T>[]) => {
    stop = undefined
    height = undefined
    root?.style.removeProperty("height")
    list.forEach((item) =>
      ["opacity", "transform", "filter", "mask-image"].forEach((prop) => item.el?.style.removeProperty(prop)),
    )
    setFaces(list.filter((item) => !item.leaving()))

    return false
  }

  return (
    <div ref={root} data-slot="composer-morph" class="relative flex flex-col justify-end">
      <For each={faces()}>
        {(item) => (
          <div
            ref={(el) => {
              item.el = el

              if (item.presence.value === 0) el.style.opacity = "0"
            }}
            data-slot="composer-face"
            inert={item.leaving()}
            aria-hidden={item.leaving() || undefined}
            class="shrink-0 origin-bottom"
            classList={{ "pointer-events-none absolute inset-x-0 bottom-0": item.leaving() }}
          >
            {props.children(item.value)}
          </div>
        )}
      </For>
    </div>
  )
}

function face<T extends { key: string }>(value: T, presence: number): Face<T> {
  const [current, set] = createSignal(value)
  const [leaving, leave] = createSignal(false)

  return { key: value.key, value: current, set, leaving, leave, presence: new Spring(presence), height: 0 }
}

function tune(spring: Spring, options: DurationOptions) {
  spring.omega = (2 * Math.PI) / options.duration
  spring.zeta = 1 - options.bounce

  return spring
}
