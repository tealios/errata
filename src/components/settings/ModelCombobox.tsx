import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { Check, ChevronDown, Loader2 } from 'lucide-react'
import { cn } from '@/lib/utils'

export interface ModelOption {
  id: string
  /** Display name; falls back to the id. */
  name?: string
  /** Right-aligned facts on the id line: price, context. */
  meta?: string
}

const RENDER_CAP = 150

/**
 * Search-as-you-type model picker shared by the LLM roles and the image
 * illustrator. Closed, it reads like a field showing the chosen model's name;
 * open, each row shows name, id and meta (price, context). An optional
 * "null" row inherits or uses the default; `allowCustom` lets a typed id
 * through for providers that don't list everything.
 */
export function ModelCombobox({
  options,
  value,
  onChange,
  loading,
  error,
  disabled,
  nullOption,
  allowCustom,
  placeholder = 'Search models',
  className,
  ariaLabel,
}: {
  options: ModelOption[]
  value: string | null
  onChange: (id: string | null) => void
  loading?: boolean
  error?: string | null
  disabled?: boolean
  /** A first row meaning "no override", e.g. Inherit · deepseek-chat. */
  nullOption?: { label: string; hint?: string | null }
  allowCustom?: boolean
  placeholder?: string
  className?: string
  ariaLabel?: string
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const rootRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLUListElement>(null)
  const listId = useId()
  const selected = value ? options.find((m) => m.id === value) : undefined

  type Row =
    | { kind: 'null' }
    | { kind: 'model'; option: ModelOption }
    | { kind: 'custom'; id: string }

  const { rows, hidden } = useMemo(() => {
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean)
    const matches = terms.length === 0
      ? options
      : options.filter((m) => terms.every((t) => m.id.toLowerCase().includes(t) || (m.name ?? '').toLowerCase().includes(t)))
    const out: Row[] = []
    if (nullOption && terms.length === 0) out.push({ kind: 'null' })
    for (const option of matches.slice(0, RENDER_CAP)) out.push({ kind: 'model', option })
    const typed = query.trim()
    if (allowCustom && typed && !options.some((m) => m.id === typed)) out.push({ kind: 'custom', id: typed })
    return { rows: out, hidden: Math.max(0, matches.length - RENDER_CAP) }
  }, [options, query, nullOption, allowCustom])

  useEffect(() => { setActive(0) }, [query])
  useEffect(() => {
    if (!open) return
    const onDown = (e: PointerEvent) => { if (!rootRef.current?.contains(e.target as Node)) close() }
    document.addEventListener('pointerdown', onDown)
    return () => document.removeEventListener('pointerdown', onDown)
  }, [open])
  useEffect(() => {
    if (open) listRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [active, open])

  function close() {
    setOpen(false)
    setQuery('')
  }

  const choose = (row: Row) => {
    onChange(row.kind === 'null' ? null : row.kind === 'custom' ? row.id : row.option.id)
    close()
    inputRef.current?.blur()
  }

  const closedLabel = value
    ? (selected?.name ?? value)
    : nullOption?.label ?? ''
  const closedHint = !value ? nullOption?.hint : null

  return (
    <div ref={rootRef} className={cn('relative min-w-0', className)}>
      <div className="relative">
        <input
          ref={inputRef}
          role="combobox"
          aria-label={ariaLabel}
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={open && rows[active] ? `${listId}-${active}` : undefined}
          disabled={disabled}
          value={open ? query : ''}
          onChange={(e) => { setQuery(e.target.value); setOpen(true) }}
          onFocus={() => setOpen(true)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') { e.preventDefault(); setOpen(true); setActive((i) => Math.min(i + 1, rows.length - 1)) }
            else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((i) => Math.max(i - 1, 0)) }
            else if (e.key === 'Enter' && open && rows[active]) { e.preventDefault(); choose(rows[active]) }
            else if (e.key === 'Escape' && open) { e.preventDefault(); e.stopPropagation(); close(); inputRef.current?.blur() }
          }}
          placeholder={open ? (loading ? 'Loading models…' : placeholder) : ''}
          spellCheck={false}
          autoComplete="off"
          className="peer h-[28px] w-full rounded-md border border-border/40 bg-transparent pl-2.5 pr-7 text-[0.75rem] placeholder:text-muted-foreground/60 focus:border-primary/40 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/20 disabled:opacity-50"
        />
        {/* The closed face: name, with what an inherit resolves to. */}
        {!open && (
          <span className="pointer-events-none absolute inset-y-0 left-2.5 right-7 flex min-w-0 items-baseline gap-1.5 overflow-hidden whitespace-nowrap pt-[5px] text-[0.75rem]">
            <span className={cn('truncate', value ? 'text-foreground/90' : 'text-muted-foreground')}>
              {closedLabel || (loading ? 'Loading…' : 'Choose a model')}
            </span>
            {closedHint && <span className="truncate font-mono text-[0.625rem] text-muted-foreground/70">{closedHint}</span>}
          </span>
        )}
        <span className="pointer-events-none absolute inset-y-0 right-2 flex items-center text-muted-foreground/60">
          {loading ? <Loader2 className="size-3 animate-spin motion-reduce:animate-none" /> : <ChevronDown className="size-3" />}
        </span>
      </div>
      {!open && error && <p className="mt-1 text-[0.625rem] text-destructive">Couldn't load models: {error}</p>}

      {open && (
        <ul
          ref={listRef}
          id={listId}
          role="listbox"
          className="absolute right-0 top-full z-50 mt-1 max-h-72 w-full min-w-[16rem] overflow-y-auto rounded-md border border-border/60 bg-popover py-1 text-popover-foreground shadow-[0_8px_24px_-8px_rgb(0_0_0/0.35)]"
        >
          {loading && options.length === 0 && (
            <li className="flex items-center gap-2 px-3 py-2 text-xs text-muted-foreground">
              <Loader2 className="size-3 animate-spin motion-reduce:animate-none" /> Loading models…
            </li>
          )}
          {!loading && rows.length === 0 && (
            <li className="px-3 py-2 text-[0.6875rem] text-muted-foreground">
              {query ? <>No model matches “{query}”.</> : 'No models listed.'}
            </li>
          )}
          {rows.map((row, i) => {
            const isSelected = row.kind === 'null' ? !value : row.kind === 'model' ? row.option.id === value : false
            return (
              <li
                key={row.kind === 'model' ? row.option.id : row.kind}
                id={`${listId}-${i}`}
                data-index={i}
                role="option"
                aria-selected={isSelected}
                onPointerDown={(e) => e.preventDefault()}
                onClick={() => choose(row)}
                onMouseEnter={() => setActive(i)}
                className={cn('cursor-pointer px-3 py-1.5', i === active && 'bg-accent/70', row.kind === 'null' && 'border-b border-border/30')}
              >
                {row.kind === 'null' ? (
                  <span className="flex items-baseline justify-between gap-2">
                    <span className="text-[0.75rem] text-foreground/80">{nullOption!.label}</span>
                    <span className="flex items-baseline gap-1.5">
                      {nullOption!.hint && <span className="truncate font-mono text-[0.625rem] text-muted-foreground">{nullOption!.hint}</span>}
                      {isSelected && <Check className="size-3 self-center text-primary" />}
                    </span>
                  </span>
                ) : row.kind === 'custom' ? (
                  <span className="block text-[0.75rem] text-foreground/80">
                    Use <span className="font-mono text-[0.6875rem]">{row.id}</span>
                  </span>
                ) : (
                  <>
                    <span className="flex items-baseline justify-between gap-2">
                      <span className="truncate text-[0.75rem] text-foreground/90">{row.option.name ?? row.option.id}</span>
                      {isSelected && <Check className="size-3 shrink-0 self-center text-primary" />}
                    </span>
                    {(row.option.name || row.option.meta) && (
                      <span className="flex items-baseline justify-between gap-2 font-mono text-[0.625rem] text-muted-foreground">
                        <span className="truncate">{row.option.name ? row.option.id : ''}</span>
                        {row.option.meta && <span className="shrink-0 tabular-nums text-foreground/65">{row.option.meta}</span>}
                      </span>
                    )}
                  </>
                )}
              </li>
            )
          })}
          {hidden > 0 && (
            <li className="px-3 py-1.5 text-[0.625rem] text-muted-foreground">{hidden} more. Keep typing to narrow.</li>
          )}
        </ul>
      )}
    </div>
  )
}
