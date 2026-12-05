import { useEffect, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api, type ImageModelInfo, type StoryMeta } from '@/lib/api'
import { useImageGenerationStatus } from '@/lib/illustrate'
import { framesFor } from '@/components/illustration/parts'
import { formatImagePrice } from '@/lib/image-price'
import { StoryReferencesCard } from '@/components/illustration/references'
import { ModelCombobox, type ModelOption } from './ModelCombobox'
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

        <SettingsCard>
          <StoryReferencesCard
            story={story}
            maxReferences={status.config.modelId && model ? model.maxReferences ?? 0 : null}
            modelName={model?.name ?? null}
          />
        </SettingsCard>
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

/** The provider's image models in the shared picker, priced per output. */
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
  const options = useMemo<ModelOption[]>(
    () => models.map((m) => ({ id: m.id, name: m.name, meta: formatImagePrice(m.price) ?? 'price unknown' })),
    [models],
  )
  const selected = models.find((m) => m.id === value)
  return (
    <div>
      <ModelCombobox
        ariaLabel="Image model"
        options={options}
        value={value || null}
        onChange={(id) => onChange(id ?? '')}
        loading={loading}
        error={error}
        disabled={disabled}
        placeholder="Search, e.g. gemini, flux, recraft"
      />
      {selected && (
        <p className="mt-1 truncate font-mono text-[0.625rem] text-muted-foreground">
          {[selected.id, formatImagePrice(selected.price), selected.maxPerRequest > 1 ? `up to ${selected.maxPerRequest} per call` : 'one per call']
            .filter(Boolean)
            .join(' · ')}
        </p>
      )}
    </div>
  )
}
