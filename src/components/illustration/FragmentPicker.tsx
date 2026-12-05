import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { api, type Fragment } from '@/lib/api'
import { cn } from '@/lib/utils'

/** Fragments that can be drawn or carry an image: everything but media itself. */
export function useSubjectFragments(storyId: string) {
  return useQuery({
    queryKey: ['fragments', storyId],
    queryFn: () => api.fragments.list(storyId),
    select: (all: Fragment[]) => all.filter((f) => !f.archived && f.type !== 'image' && f.type !== 'icon'),
  })
}

const TYPE_ORDER = ['character', 'knowledge', 'prose', 'guideline']

function rank(type: string) {
  const i = TYPE_ORDER.indexOf(type)
  return i < 0 ? TYPE_ORDER.length : i
}

export function fragmentLabel(f: Pick<Fragment, 'name' | 'content' | 'id' | 'type'>): string {
  if (f.name?.trim()) return f.name.trim()
  const text = f.content.replace(/\s+/g, ' ').trim()
  return text ? (text.length > 60 ? `${text.slice(0, 59)}…` : text) : f.id
}

/**
 * Search-as-you-type fragment list. Characters first, then knowledge,
 * passages, and the rest; a "none" row on top when allowed.
 */
export function FragmentPicker({
  storyId,
  onPick,
  noneLabel,
  exclude,
  autoFocus,
  className,
  label,
}: {
  storyId: string
  onPick: (fragment: Fragment | null) => void
  /** Show a first row that picks nothing, with this label. */
  noneLabel?: string
  exclude?: string[]
  autoFocus?: boolean
  className?: string
  label: string
}) {
  const { data: fragments, isLoading } = useSubjectFragments(storyId)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLUListElement>(null)
  const listId = useId()

  useEffect(() => { if (autoFocus) inputRef.current?.focus() }, [autoFocus])

  const rows = useMemo(() => {
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean)
    const list = (fragments ?? [])
      .filter((f) => !exclude?.includes(f.id))
      .filter((f) => terms.every((t) =>
        f.name.toLowerCase().includes(t) || f.type.toLowerCase().includes(t) || f.id.toLowerCase().includes(t)
        || (f.type === 'prose' && f.content.toLowerCase().includes(t))))
      .sort((a, b) => rank(a.type) - rank(b.type) || fragmentLabel(a).localeCompare(fragmentLabel(b)))
      .slice(0, 80)
    return [...(noneLabel && terms.length === 0 ? [null] : []), ...list] as Array<Fragment | null>
  }, [fragments, query, exclude, noneLabel])

  useEffect(() => { setActive(0) }, [query])
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [active])

  return (
    <div className={cn('overflow-hidden rounded-md border border-border/50 bg-popover', className)}>
      <input
        ref={inputRef}
        role="combobox"
        aria-label={label}
        aria-expanded="true"
        aria-controls={listId}
        aria-activedescendant={rows[active] !== undefined ? `${listId}-${active}` : undefined}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') { e.preventDefault(); setActive((i) => Math.min(i + 1, rows.length - 1)) }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((i) => Math.max(i - 1, 0)) }
          else if (e.key === 'Enter' && rows[active] !== undefined) { e.preventDefault(); onPick(rows[active]) }
        }}
        placeholder={isLoading ? 'Loading fragments…' : 'Search characters, places, passages…'}
        spellCheck={false}
        autoComplete="off"
        className="w-full border-b border-border/40 bg-transparent px-3 py-2 text-[0.75rem] placeholder:text-muted-foreground/60 focus:outline-none"
      />
      <ul ref={listRef} id={listId} role="listbox" className="max-h-64 overflow-y-auto overscroll-contain py-1">
        {rows.length === 0 && !isLoading && (
          <li className="px-3 py-2 text-[0.6875rem] text-muted-foreground">Nothing matches “{query}”.</li>
        )}
        {rows.map((f, i) => (
          <li
            key={f?.id ?? '__none__'}
            id={`${listId}-${i}`}
            data-index={i}
            role="option"
            aria-selected={i === active}
            onPointerDown={(e) => e.preventDefault()}
            onClick={() => onPick(f)}
            onMouseEnter={() => setActive(i)}
            className={cn('flex cursor-pointer items-baseline justify-between gap-3 px-3 py-1.5', i === active && 'bg-accent/70')}
          >
            {f ? (
              <>
                <span className={cn('truncate text-[0.8125rem] text-foreground/90', f.type === 'prose' && 'font-prose italic')}>
                  {fragmentLabel(f)}
                </span>
                <span className="shrink-0 text-[0.625rem] text-muted-foreground">{f.type}</span>
              </>
            ) : (
              <span className="text-[0.8125rem] text-muted-foreground">{noneLabel}</span>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}
