import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Loader2 } from 'lucide-react'
import { api, type ImageModelInfo, type StoryMeta } from '@/lib/api'
import { useImageGenerationStatus } from '@/lib/illustrate'
import { framesFor } from '@/components/illustration/parts'
import { formatImagePrice } from '@/lib/image-price'
import { SectionHeading, SettingsCard, SettingRow, SegmentedControl, SettingsSelect } from './primitives'

const REASON_COPY: Record<string, string> = {
  'no-provider': 'Off. Choose a provider to turn on Illustrate.',
  'provider-missing': 'The chosen provider was deleted. Choose another.',
  'provider-disabled': 'The chosen provider is switched off in Providers.',
  'provider-unsupported': 'Image generation works through OpenRouter for now.',
  'no-model': 'Choose an image model to turn on Illustrate.',
}

/**
 * Settings → Image Generation. The model and run defaults are global (one
 * illustrator for every story); the house style belongs to this story, since
 * each book has its own look.
 */
export function ImageGenerationSettings({
  story,
  onManageProviders,
}: {
  story: StoryMeta
  onManageProviders: () => void
}) {
  const queryClient = useQueryClient()
  const { data: status, isLoading } = useImageGenerationStatus()

  const update = useMutation({
    mutationFn: (patch: Parameters<typeof api.images.updateConfig>[0]) => api.images.updateConfig(patch),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['image-generation-status'] }),
  })

  const providerId = status?.config.providerId ?? ''
  const providerOk = !!status?.eligibleProviders.some((p) => p.id === providerId)

  const { data: catalog, isLoading: catalogLoading, error: catalogError } = useQuery({
    queryKey: ['image-models', providerId],
    queryFn: async () => {
      const res = await api.images.models(providerId)
      if (res.error) throw new Error(res.error)
      return res.models
    },
    enabled: providerOk,
    staleTime: 60 * 60 * 1000,
  })

  const model = catalog?.find((m) => m.id === status?.config.modelId) ?? status?.model ?? null
  const frames = useMemo(() => framesFor(model?.aspectRatios), [model])

  if (isLoading || !status) {
    return (
      <div>
        <SectionHeading label="Image Generation" helpTopic="images#overview" />
        <p className="px-1 text-[0.6875rem] text-muted-foreground">Loading…</p>
      </div>
    )
  }

  const off = !providerId

  return (
    <div>
      <SectionHeading label="Image Generation" helpTopic="images#overview" />
      <div className="space-y-3">
        <SettingsCard>
          <SettingRow
            label="Illustrator"
            description={status.eligibleProviders.length === 0
              ? 'Needs an OpenRouter provider.'
              : 'Which provider draws illustrations.'}
          >
            {status.eligibleProviders.length === 0 ? (
              <button
                type="button"
                onClick={onManageProviders}
                className="rounded-md border border-border/40 px-2.5 py-1 text-[0.6875rem] text-foreground/80 transition-colors hover:border-primary/30 hover:bg-primary/[0.04]"
              >
                Add provider
              </button>
            ) : (
              <SettingsSelect
                className="max-w-[11rem]"
                value={providerId}
                onChange={(v) => update.mutate({ providerId: v || null, ...(v ? {} : { modelId: null }) })}
              >
                <option value="">Off</option>
                {status.eligibleProviders.map((p) => (
                  <option key={p.id} value={p.id}>{p.name}</option>
                ))}
                {providerId && !providerOk && <option value={providerId}>(unavailable)</option>}
              </SettingsSelect>
            )}
          </SettingRow>

          <div className={off ? 'pointer-events-none opacity-40' : undefined} aria-disabled={off || undefined}>
            <div className="px-3 py-2.5">
              <p className="text-[0.75rem] font-medium text-foreground/80">Model</p>
              <p className="mb-2 text-[0.6875rem] text-muted-foreground">Frames and draft counts follow what the model accepts.</p>
              <ImageModelPicker
                models={catalog ?? []}
                loading={catalogLoading}
                error={catalogError ? (catalogError as Error).message : null}
                value={status.config.modelId ?? ''}
                onChange={(id) => update.mutate({ modelId: id || null })}
                disabled={off}
              />
            </div>
          </div>

          <SettingRow label="Frame" description="The shape new illustrations start with." disabled={off || !status.config.modelId}>
            <SettingsSelect
              className="max-w-[8rem] font-mono"
              value={frames.includes(status.config.defaultAspectRatio) ? status.config.defaultAspectRatio : frames[0] ?? ''}
              onChange={(v) => update.mutate({ defaultAspectRatio: v })}
            >
              {frames.map((f) => <option key={f} value={f}>{f}</option>)}
            </SettingsSelect>
          </SettingRow>

          <SettingRow label="Drafts" description="How many Guided and Freeform draw at once. Automatic always draws one." disabled={off || !status.config.modelId}>
            <SegmentedControl
              value={String(status.config.defaultCount) as '1' | '2' | '3' | '4'}
              options={(['1', '2', '3', '4'] as const).map((n) => ({ value: n, label: n }))}
              onChange={(v) => update.mutate({ defaultCount: Number(v) })}
            />
          </SettingRow>
        </SettingsCard>

        <p className="px-1 text-[0.6875rem] leading-snug text-muted-foreground" role="status">
          {status.available
            ? 'Ready. Passages show Illustrate in their actions.'
            : REASON_COPY[status.reason ?? 'no-provider']}
        </p>

        <HouseStyle story={story} />
      </div>
    </div>
  )
}

function HouseStyle({ story }: { story: StoryMeta }) {
  const queryClient = useQueryClient()
  const saved = story.settings.imageStyle ?? ''
  const [draft, setDraft] = useState(saved)
  useEffect(() => { setDraft(saved) }, [saved])

  const save = useMutation({
    mutationFn: (imageStyle: string) => api.settings.update(story.id, { imageStyle }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['story', story.id] }),
  })

  const placement = story.settings.imageStylePlacement ?? 'end'
  const place = useMutation({
    mutationFn: (imageStylePlacement: 'start' | 'end') => api.settings.update(story.id, { imageStylePlacement }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['story', story.id] }),
  })

  const dirty = draft.trim() !== saved.trim()

  return (
    <SettingsCard>
      <div className="px-3 py-2.5">
        <div className="flex items-baseline justify-between gap-2">
          <label htmlFor="image-house-style" className="text-[0.75rem] font-medium text-foreground/80">House style</label>
          <span className="text-[0.625rem] text-muted-foreground">
            {save.isPending ? 'Saving…' : dirty ? 'Unsaved' : 'This story'}
          </span>
        </div>
        <p className="mb-2 text-[0.6875rem] text-muted-foreground">Added to every illustration prompt in this story, so the book keeps one look.</p>
        <textarea
          id="image-house-style"
          value={draft}
          maxLength={500}
          rows={3}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => { if (dirty) save.mutate(draft) }}
          placeholder="E.g. Pen-and-ink with watercolour wash, muted ochre and slate, 19th-century engraving texture."
          className="w-full resize-y rounded-md border border-border/40 bg-transparent px-2.5 py-2 font-prose text-[0.875rem] leading-snug placeholder:text-muted-foreground/60 focus:border-primary/40 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/20"
        />
      </div>
      <SettingRow
        label="Placement"
        description={placement === 'start' ? 'Leads the prompt. Most models weigh it heavily.' : 'Closes the prompt, after the scene.'}
        disabled={!saved.trim()}
      >
        <SegmentedControl
          value={placement}
          options={[{ value: 'start', label: 'Start' }, { value: 'end', label: 'End' }]}
          onChange={(v) => place.mutate(v)}
        />
      </SettingRow>
    </SettingsCard>
  )
}

/** Search-as-you-type picker over the provider's image models. */
function ImageModelPicker({
  models,
  loading,
  error,
  value,
  onChange,
  disabled,
}: {
  models: ImageModelInfo[]
  loading: boolean
  error: string | null
  value: string
  onChange: (id: string) => void
  disabled?: boolean
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const rootRef = useRef<HTMLDivElement>(null)
  const listRef = useRef<HTMLUListElement>(null)
  const listId = useId()
  const selected = models.find((m) => m.id === value)

  const results = useMemo(() => {
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean)
    if (terms.length === 0) return models
    return models.filter((m) => terms.every((t) => m.id.toLowerCase().includes(t) || m.name.toLowerCase().includes(t)))
  }, [models, query])

  useEffect(() => { setActive(0) }, [query])
  useEffect(() => {
    if (!open) return
    const onDown = (e: PointerEvent) => { if (!rootRef.current?.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('pointerdown', onDown)
    return () => document.removeEventListener('pointerdown', onDown)
  }, [open])
  useEffect(() => {
    if (open) listRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [active, open])

  const choose = (id: string) => {
    onChange(id)
    setOpen(false)
    setQuery('')
  }

  return (
    <div ref={rootRef} className="relative">
      <input
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open && results[active] ? `${listId}-${active}` : undefined}
        disabled={disabled}
        value={open ? query : (selected?.name ?? value)}
        onChange={(e) => { setQuery(e.target.value); setOpen(true) }}
        onFocus={() => setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') { e.preventDefault(); setOpen(true); setActive((i) => Math.min(i + 1, results.length - 1)) }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((i) => Math.max(i - 1, 0)) }
          else if (e.key === 'Enter' && open && results[active]) { e.preventDefault(); choose(results[active].id) }
          else if (e.key === 'Escape' && open) { e.preventDefault(); e.stopPropagation(); setOpen(false) }
        }}
        placeholder={loading ? 'Loading image models…' : 'Search, e.g. gemini, flux, recraft'}
        spellCheck={false}
        autoComplete="off"
        className="w-full rounded-md border border-border/40 bg-transparent px-2.5 py-1.5 text-[0.75rem] placeholder:text-muted-foreground/60 focus:border-primary/40 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/20"
      />
      {!open && selected && (
        <p className="mt-1 truncate font-mono text-[0.625rem] text-muted-foreground">
          {[selected.id, formatImagePrice(selected.price), selected.maxPerRequest > 1 ? `up to ${selected.maxPerRequest} per call` : 'one per call']
            .filter(Boolean)
            .join(' · ')}
        </p>
      )}
      {!open && error && <p className="mt-1 text-[0.6875rem] text-destructive">Couldn't load image models: {error}</p>}

      {open && (
        <ul
          ref={listRef}
          id={listId}
          role="listbox"
          className="absolute inset-x-0 top-full z-50 mt-1 max-h-72 overflow-y-auto rounded-md border border-border/60 bg-popover py-1 text-popover-foreground shadow-[0_8px_24px_-8px_rgb(0_0_0/0.35)]"
        >
          {loading && (
            <li className="flex items-center gap-2 px-3 py-2 text-xs text-muted-foreground">
              <Loader2 className="size-3 animate-spin motion-reduce:animate-none" /> Loading image models…
            </li>
          )}
          {!loading && results.length === 0 && (
            <li className="px-3 py-2 text-[0.6875rem] text-muted-foreground">No image model matches “{query}”.</li>
          )}
          {results.map((m, i) => (
            <li
              key={m.id}
              id={`${listId}-${i}`}
              data-index={i}
              role="option"
              aria-selected={m.id === value}
              onPointerDown={(e) => e.preventDefault()}
              onClick={() => choose(m.id)}
              onMouseEnter={() => setActive(i)}
              className={`cursor-pointer px-3 py-1.5 ${i === active ? 'bg-accent/70' : ''}`}
            >
              <span className="flex items-baseline justify-between gap-2">
                <span className="truncate text-[0.75rem] text-foreground/90">{m.name}</span>
                {m.id === value && <span className="shrink-0 text-[0.625rem] text-primary">current</span>}
              </span>
              <span className="flex items-baseline justify-between gap-2 font-mono text-[0.625rem] text-muted-foreground">
                <span className="truncate">{m.id}</span>
                <span className="shrink-0 tabular-nums text-foreground/65">{formatImagePrice(m.price) ?? 'price unknown'}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
