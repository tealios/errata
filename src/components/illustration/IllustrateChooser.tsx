import { useEffect, useRef } from 'react'
import { ChevronLeft } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { IllustrationMode } from '@/lib/api'

const MODES: Array<{ mode: IllustrationMode; name: string; line: string }> = [
  { mode: 'auto', name: 'Automatic', line: 'The librarian picks the moment. One image, straight onto the page.' },
  { mode: 'guided', name: 'Guided', line: 'Point the librarian at a moment or mood; choose frame and drafts.' },
  { mode: 'freeform', name: 'Freeform', line: 'Write the whole prompt yourself.' },
]

/**
 * The prose toolbar's Illustrate step: three ways to brief the illustrator.
 * Replaces the toolbar in place, like Redo's direction box does.
 */
export function IllustrateChooser({
  onChoose,
  onBack,
  busy,
}: {
  onChoose: (mode: IllustrationMode) => void
  onBack: () => void
  busy?: boolean
}) {
  const firstRef = useRef<HTMLButtonElement>(null)
  useEffect(() => { firstRef.current?.focus() }, [])

  return (
    <div
      role="menu"
      aria-label="Illustrate this passage"
      className="w-full max-w-sm overflow-hidden rounded-xl border border-border/40 bg-popover/95 shadow-lg shadow-black/[0.06] backdrop-blur-md"
      onKeyDown={(e) => {
        if (e.key === 'Escape') { e.stopPropagation(); onBack() }
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault()
          const items = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'))
          const i = items.indexOf(document.activeElement as HTMLButtonElement)
          items[(i + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length]?.focus()
        }
      }}
      data-component-id="illustrate-chooser"
    >
      <div className="flex items-center gap-1 border-b border-border/20 px-1.5 py-1">
        <button
          type="button"
          onClick={onBack}
          aria-label="Back to actions"
          className="rounded-md p-1 text-muted-foreground/60 transition-colors hover:bg-accent/60 hover:text-foreground"
        >
          <ChevronLeft className="size-3" />
        </button>
        <span className="text-[0.625rem] text-muted-foreground">Illustrate</span>
      </div>
      <div className="p-1">
        {MODES.map((m, i) => (
          <button
            key={m.mode}
            ref={i === 0 ? firstRef : undefined}
            role="menuitem"
            type="button"
            disabled={m.mode === 'auto' && busy}
            onClick={() => onChoose(m.mode)}
            className={cn(
              'block w-full rounded-lg px-3 py-2 text-left transition-colors hover:bg-accent/60 focus-visible:bg-accent/60 focus-visible:outline-none disabled:opacity-40',
            )}
            data-component-id={`illustrate-${m.mode}`}
          >
            <span className="block font-display text-[1.0625rem] leading-tight text-foreground">{m.name}</span>
            <span className="mt-0.5 block text-[0.6875rem] leading-snug text-muted-foreground">{m.line}</span>
          </button>
        ))}
      </div>
    </div>
  )
}
