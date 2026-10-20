import { createEffect, createMemo, createSignal, For, on, Show, untrack } from "solid-js"
import { DragDropProvider, PointerSensor } from "@dnd-kit/solid"
import { isSortable, useSortable } from "@dnd-kit/solid/sortable"
import { AutoScroller, Feedback, PointerActivationConstraints } from "@dnd-kit/dom"
import { RestrictToVerticalAxis } from "@dnd-kit/abstract/modifiers"
import { RestrictToElement } from "@dnd-kit/dom/modifiers"
import { arrayMove } from "@dnd-kit/helpers"
import { Button } from "@opencode/ui/button"
import { Icon } from "@opencode/ui/icon"
import { IconButton } from "@opencode/ui/icon-button"
import { Tooltip } from "@opencode/ui/tooltip"
import { useLanguage } from "@/runtime/i18n/language"
import type { SessionQueueView } from "./queue"
import { Grow } from "./grow"
import "./queue-panel.css"

type QueueRow = ReturnType<SessionQueueView["rows"]>[number]

// Pullout above the composer listing the prompts queued behind the current
// turn. The panel slides under the composer card (negative margin, opaque
// composer background) so the two read as one attached surface.
export function SessionQueuePanel(props: { queue: SessionQueueView }) {
  const language = useLanguage()
  // A removed prompt stays drawn in its slot while it closes; the last prompts stay while the emptied panel closes.
  const [shown, setShown] = createSignal(props.queue.rows())
  const live = createMemo(() => props.queue.rows().map((row) => row.key))
  // Prompts queued while the panel is open grow in at their slot; the panel's first prompts arrive with it.
  const appearing = new Set<string>()
  const count = () => (live().length > 0 ? live().length : shown().length)
  let listRef!: HTMLDivElement

  createEffect(
    on(
      () => props.queue.rows(),
      (next) => {
        if (next.length === 0) return
        const previous = untrack(shown)
        next.forEach((row) => {
          if (previous.length > 0 && !previous.some((item) => item.key === row.key)) appearing.add(row.key)
        })
        setShown(keepLeaving(previous, next))
      },
      { defer: true },
    ),
  )

  return (
    <Grow when={props.queue.rows().length > 0} skirt={12} class="relative z-0" onClosed={() => setShown([])}>
      <div
        data-component="session-queue-panel"
        inert={props.queue.rows().length === 0}
        class="-mb-3 rounded-xl bg-v2-background-bg-base px-1.5 pt-1.5 shadow-[inset_0_0_0_0.5px_var(--v2-border-border-base)]"
        // Match the composer overlap so the scroll crop meets the input edge.
        classList={{ "pb-3": count() > 4, "pb-[18px]": count() <= 4 }}
      >
        <Grow when={count() > 3} fade>
          <div class="px-1.5 pt-1 pb-px text-[11px] font-[530] uppercase leading-[var(--line-height-tight)] tracking-[0.05px] text-v2-text-text-muted [font-variant-numeric:tabular-nums]">
            {language.plural("session.queue.count", count())}
          </div>
        </Grow>
        <DragDropProvider
          sensors={(defaults) => [
            ...defaults.filter((sensor) => sensor !== PointerSensor),
            PointerSensor.configure({
              activationConstraints: [new PointerActivationConstraints.Distance({ value: 4 })],
            }),
          ]}
          modifiers={[RestrictToVerticalAxis, RestrictToElement.configure({ element: () => listRef })]}
          plugins={(defaults) => [
            ...defaults.filter((plugin) => plugin !== AutoScroller && plugin !== Feedback),
            AutoScroller.configure({ acceleration: 8, threshold: { x: 0, y: 0.05 } }),
            Feedback.configure({ dropAnimation: null }),
          ]}
          onDragEnd={(event) => {
            const source = event.operation.source

            if (event.canceled || !isSortable(source)) return

            if (source.initialIndex === source.index) return
            void props.queue.reorder(
              arrayMove(
                props.queue.rows().map((row) => row.id),
                source.initialIndex,
                source.index,
              ),
            )
          }}
        >
          {/* Keyed on stable row keys so store updates and rewrites move row elements instead of
              remounting them, which would kill an in-flight drag. */}
          {/* Four 32px rows, four 1px gaps, and half a row hint at more queued prompts. */}
          <div
            ref={listRef}
            data-slot="session-queue-list"
            class="flex flex-col gap-px"
            classList={{ "max-h-[148px] overflow-y-auto": count() > 4 }}
            style={{
              "mask-image":
                count() > 4
                  ? "linear-gradient(to bottom, transparent, black 8px, black calc(100% - 12px), transparent)"
                  : undefined,
            }}
          >
            <For each={shown().map((row) => row.key)}>
              {(key) => (
                <SessionQueueRow
                  queue={props.queue}
                  rowKey={key}
                  index={live().indexOf(key)}
                  appear={appearing.delete(key)}
                  onClosed={() => setShown((rows) => rows.filter((row) => row.key !== key))}
                />
              )}
            </For>
          </div>
        </DragDropProvider>
      </div>
    </Grow>
  )
}

// The next rows, with each row that left kept after the row it followed.
function keepLeaving<T extends { key: string }>(previous: T[], next: T[]) {
  return previous.reduce(
    (rows, row, index) => {
      if (rows.some((item) => item.key === row.key)) return rows
      const before = previous.slice(0, index).findLast((item) => rows.some((entry) => entry.key === item.key))
      const at = before ? rows.findIndex((item) => item.key === before.key) + 1 : 0

      return [...rows.slice(0, at), row, ...rows.slice(at)]
    },
    [...next],
  )
}

function SessionQueueRow(props: {
  queue: SessionQueueView
  rowKey: string
  index: number
  appear: boolean
  onClosed: () => void
}) {
  const language = useLanguage()

  // A row that left keeps showing its prompt while it closes.
  const row = createMemo((last?: QueueRow) => props.queue.rows().find((entry) => entry.key === props.rowKey) ?? last)

  const id = () => row()?.id ?? ""
  const editing = () => props.queue.editing() === id()
  // While the turn is stopped the queue stays parked, so the first prompt
  // shows its actions without hover and its label reads Send: that is how a
  // parked queue resumes.
  const active = () => !props.queue.working() && props.index === 0

  const sortable = useSortable({
    get id() {
      return props.rowKey
    },
    get index() {
      return props.index
    },
    get disabled() {
      return props.queue.busy() || props.index < 0
    },
  })

  return (
    // An emptied panel closes over its last rows, so they stay open inside it.
    <Grow
      ref={sortable.ref}
      when={props.index >= 0 || props.queue.rows().length === 0}
      appear={props.appear}
      fade
      onClosed={props.onClosed}
    >
      <Show when={row()}>
        {(entry) => (
          <div
            data-component="session-queue-row"
            class="group/queue-row flex h-8 shrink-0 items-center justify-between gap-2 rounded-md py-1 ps-0.5 pe-2"
            classList={{
              "bg-v2-overlay-simple-overlay-hover": editing(),
              "opacity-60": sortable.isDragSource(),
            }}
          >
            <div class="flex min-w-0 flex-1 items-center gap-2">
              <button
                ref={sortable.handleRef}
                type="button"
                class="grid shrink-0 cursor-grab touch-none grid-cols-2 gap-x-[2px] gap-y-[2.25px] p-1"
                aria-label={language.t("session.queue.reorder")}
              >
                <For each={Array.from({ length: 6 })}>
                  {() => <span class="size-[2px] bg-v2-background-bg-layer-04" />}
                </For>
              </button>
              <div class="flex min-w-0 items-center gap-4">
                <button
                  type="button"
                  data-action="session-queue-edit"
                  dir="auto"
                  disabled={props.queue.busy()}
                  class="max-w-full min-w-0 self-start truncate rounded-sm text-start text-[13px] font-[440] leading-[var(--line-height-compact)]"
                  classList={{
                    "text-v2-text-text-faint": editing(),
                    "cursor-text text-v2-text-text-base hover:bg-v2-overlay-simple-overlay-hover": !editing(),
                  }}
                  onClick={() => props.queue.edit(id())}
                >
                  {entry().text ||
                    (entry().attachments ? language.plural("session.queue.attachments", entry().attachments) : "")}
                </button>
                <Show when={entry().attachments && entry().text}>
                  <span class="shrink-0 whitespace-nowrap text-[13px] font-[440] leading-[var(--line-height-compact)] text-v2-text-text-muted">
                    {language.plural("session.queue.attachments", entry().attachments)}
                  </span>
                </Show>
              </div>
            </div>
            <div
              data-slot="session-queue-actions"
              class="flex shrink-0 items-center gap-1.5"
              classList={{
                "opacity-0 focus-within:opacity-100 group-hover/queue-row:opacity-100 [@media(hover:none)]:opacity-100":
                  !active() && !editing(),
                "pointer-events-none": props.queue.busy(),
              }}
            >
              <Show when={!editing()}>
                <Tooltip
                  placement="top"
                  inactive={!props.queue.working()}
                  value={language.t("session.queue.steerTooltip")}
                >
                  <Button
                    data-action="session-queue-steer"
                    type="button"
                    size="small"
                    variant="ghost-faint"
                    icon="arrow-up"
                    disabled={props.queue.busy()}
                    class="![font-weight:530]"
                    onClick={() => void props.queue.steer(id())}
                  >
                    {props.queue.working() ? language.t("session.queue.steer") : language.t("session.queue.send")}
                  </Button>
                </Tooltip>
                <Tooltip placement="top" value={language.t("session.queue.undo")}>
                  <IconButton
                    data-action="session-queue-undo"
                    type="button"
                    size="small"
                    variant="ghost-muted"
                    icon={<Icon name="outline-undo" />}
                    disabled={props.queue.busy()}
                    aria-label={language.t("session.queue.undo")}
                    onClick={() => props.queue.undo(id())}
                  />
                </Tooltip>
              </Show>
              <Tooltip placement="top" value={language.t("session.queue.remove")}>
                <IconButton
                  data-action="session-queue-remove"
                  type="button"
                  size="small"
                  variant="ghost-muted"
                  icon={<Icon name="outline-xmark" />}
                  disabled={props.queue.busy()}
                  aria-label={language.t("session.queue.remove")}
                  onClick={() => void props.queue.remove(id())}
                />
              </Tooltip>
            </div>
          </div>
        )}
      </Show>
    </Grow>
  )
}
