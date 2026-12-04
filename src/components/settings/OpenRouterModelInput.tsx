import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ImageIcon, Loader2 } from 'lucide-react'
import { api, type OpenRouterCatalogModel } from '@/lib/api'

const MAX_RESULTS = 60

export function isOpenRouterTarget(preset?: string, baseURL?: string): boolean {
  return preset === 'openrouter' || (baseURL ?? '').includes('openrouter.ai')
}

/** OpenRouter's public catalogue; loads once per hour at most. */
export function useOpenRouterCatalog(enabled: boolean) {
  return useQuery({
    queryKey: ['openrouter-catalog'],
    queryFn: async () => {
      const res = await api.config.openRouterCatalog()
      if (res.error) throw new Error(res.error)
      return res.models
    },
    enabled,
    staleTime: 60 * 60 * 1000,
    retry: 1,
  })
}

function formatContext(tokens?: number): string | null {
  if (!tokens) return null
  if (tokens >= 1_000_000) return `${+(tokens / 1_000_000).toFixed(1)}M`
  return `${Math.round(tokens / 1000)}K`
}

function formatPrice(m: OpenRouterCatalogModel): string | null {
  if (m.isFree) return 'free'
  if (m.promptPrice == null) return null
  const p = m.promptPrice
  return `$${p < 1 ? +p.toFixed(3) : +p.toFixed(2)}/M`
}

/** Every whitespace-separated term must appear in the id or name; id-prefix and name-prefix hits rank first. */
export function filterCatalog(models: OpenRouterCatalogModel[], query: string): OpenRouterCatalogModel[] {
  const q = query.trim().toLowerCase()
  if (!q) return models.slice(0, MAX_RESULTS)
  const terms = q.split(/\s+/)
  const scored: Array<{ m: OpenRouterCatalogModel; score: number }> = []
  for (const m of models) {
    const id = m.id.toLowerCase()
    const name = m.name.toLowerCase()
    if (!terms.every(t => id.includes(t) || name.includes(t))) continue
    const slug = id.split('/').pop() ?? id
    const score = id === q ? 0
      : slug.startsWith(q) || id.startsWith(q) ? 1
        : name.startsWith(q) || name.includes(`: ${q}`) ? 2
          : 3
    scored.push({ m, score })
  }
  scored.sort((a, b) => a.score - b.score)
  return scored.slice(0, MAX_RESULTS).map(s => s.m)
}

/**
 * Model ID input with autocomplete from OpenRouter's catalogue. Free text is
 * always allowed, so unlisted or brand-new model IDs still work.
 */
export function OpenRouterModelInput({
  value,
  onChange,
  className = '',
  inputClassName = '',
  placeholder = 'Search models, e.g. claude or deepseek',
}: {
  value: string
  onChange: (modelId: string) => void
  className?: string
  inputClassName?: string
  placeholder?: string
}) {
  const { data: models, isLoading, error } = useOpenRouterCatalog(true)
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState<string | null>(null)
  const [active, setActive] = useState(0)
  const listRef = useRef<HTMLUListElement>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  const listId = useId()

  // While the user hasn't typed since opening, show everything (newest first)
  // instead of filtering by the already-selected ID.
  const results = useMemo(() => filterCatalog(models ?? [], query ?? ''), [models, query])
  const selected = models?.find(m => m.id === value)

  useEffect(() => { setActive(0) }, [query])

  useEffect(() => {
    if (!open) return
    const onDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) { setOpen(false); setQuery(null) }
    }
    document.addEventListener('pointerdown', onDown)
    return () => document.removeEventListener('pointerdown', onDown)
  }, [open])

  useEffect(() => {
    if (!open) return
    listRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [active, open])

  const choose = (id: string) => {
    onChange(id)
    setOpen(false)
    setQuery(null)
  }

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      if (!open) { setOpen(true); return }
      setActive(i => Math.min(i + 1, results.length - 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActive(i => Math.max(i - 1, 0))
    } else if (e.key === 'Enter') {
      if (open && results[active]) {
        e.preventDefault()
        choose(results[active].id)
      }
    } else if (e.key === 'Escape') {
      if (open) {
        e.preventDefault()
        e.stopPropagation()
        setOpen(false)
        setQuery(null)
      }
    } else if (e.key === 'Tab') {
      setOpen(false)
      setQuery(null)
    }
  }

  const showList = open && (results.length > 0 || isLoading)

  return (
    <div ref={rootRef} className={`relative ${className}`} data-component-id="openrouter-model-input">
      <input
        role="combobox"
        aria-expanded={showList}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={showList && results[active] ? `${listId}-${active}` : undefined}
        value={value}
        onChange={(e) => {
          onChange(e.target.value)
          setQuery(e.target.value)
          setOpen(true)
        }}
        onFocus={() => setOpen(true)}
        onClick={() => setOpen(true)}
        onKeyDown={onKeyDown}
        spellCheck={false}
        autoComplete="off"
        placeholder={placeholder}
        className={inputClassName}
      />
      {selected && !open && (
        <p className="mt-1 truncate text-[0.6875rem] text-muted-foreground">
          {selected.name}
          {formatContext(selected.contextLength) && <> · {formatContext(selected.contextLength)} context</>}
          {formatPrice(selected) && <> · {formatPrice(selected)}</>}
        </p>
      )}
      {!selected && !open && value && models && (
        <p className="mt-1 text-[0.6875rem] italic text-muted-foreground">Not in OpenRouter's list. It'll be sent as typed.</p>
      )}
      {error && !open && (
        <p className="mt-1 text-[0.6875rem] text-muted-foreground">Couldn't load OpenRouter's model list. Type the model ID directly.</p>
      )}

      {showList && (
        <ul
          ref={listRef}
          id={listId}
          role="listbox"
          className="absolute inset-x-0 top-full z-50 mt-1 max-h-72 overflow-y-auto rounded-md border border-border/60 bg-popover py-1 text-popover-foreground shadow-[0_8px_24px_-8px_rgb(0_0_0/0.35)]"
        >
          {isLoading && (
            <li className="flex items-center gap-2 px-3 py-2 text-xs text-muted-foreground">
              <Loader2 className="size-3 animate-spin" /> Loading OpenRouter models…
            </li>
          )}
          {results.map((m, i) => {
            const ctx = formatContext(m.contextLength)
            const price = formatPrice(m)
            return (
              <li
                key={m.id}
                id={`${listId}-${i}`}
                data-index={i}
                role="option"
                aria-selected={i === active}
                onPointerDown={(e) => e.preventDefault()}
                onClick={() => choose(m.id)}
                onMouseMove={() => setActive(i)}
                className={`cursor-pointer px-3 py-1.5 ${i === active ? 'bg-primary/10' : ''}`}
              >
                <div className="flex items-baseline justify-between gap-3">
                  <span className={`truncate text-[0.8125rem] ${m.id === value ? 'text-primary' : 'text-foreground'}`}>{m.name}</span>
                  <span className="flex shrink-0 items-center gap-2 text-[0.625rem] tabular-nums text-muted-foreground">
                    {m.supportsImages && <ImageIcon className="size-3" aria-label="Reads images" />}
                    {ctx && <span>{ctx}</span>}
                    {price && <span className={m.isFree ? 'text-primary' : ''}>{price}</span>}
                  </span>
                </div>
                <div className="truncate font-mono text-[0.6875rem] text-muted-foreground">{m.id}</div>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
