import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Loader2 } from 'lucide-react'
import { api, type Fragment, type StoryMeta } from '@/lib/api'
import { draftImageUrl, type DraftBatch, type ImageKind } from '@/lib/api/images'
import { useImageGenerationStatus } from '@/lib/illustrate'
import { resolveModel, resolveProvider } from '@/lib/model-role-helpers'
import { ProviderSelect } from '@/components/settings/ProviderSelect'
import { ModelSelect } from '@/components/settings/ModelSelect'
import { cn } from '@/lib/utils'

/** The model role story setup resolves through (story-setup.chat → story-setup → generation). */
export const SETUP_MODEL_ROLE = 'story-setup'
/** The agent name the capability check resolves. */
export const SETUP_AGENT_ROLE = 'story-setup.chat'

export function useStory(storyId: string) {
  return useQuery({
    queryKey: ['story', storyId],
    queryFn: () => api.stories.get(storyId),
  })
}

// ── Model picker ───────────────────────────────────────

/**
 * Which model shapes the story. Closed it is one quiet line; open it is the
 * same provider + model pair as Settings → Models, writing the story's
 * Story Setup override so the choice sticks.
 */
export function SetupModelPicker({ storyId, disabled }: { storyId: string; disabled?: boolean }) {
  const queryClient = useQueryClient()
  const [open, setOpen] = useState(false)
  const { data: story } = useStory(storyId)
  const { data: globalConfig } = useQuery({
    queryKey: ['global-config'],
    queryFn: () => api.config.getProviders(),
  })

  const mutation = useMutation({
    mutationFn: (modelOverrides: NonNullable<StoryMeta['settings']['modelOverrides']>) =>
      api.settings.update(storyId, { modelOverrides }),
    onSuccess: () => Promise.all([
      queryClient.invalidateQueries({ queryKey: ['story', storyId] }),
      queryClient.invalidateQueries({ queryKey: ['model-capabilities', storyId] }),
    ]),
  })

  if (!story || !globalConfig) return null

  const settings = story.settings
  const overrides = settings.modelOverrides ?? {}
  const direct = overrides[SETUP_MODEL_ROLE] ?? {}
  const effectiveProviderId = resolveProvider(SETUP_MODEL_ROLE, settings, globalConfig)
  const currentModel = resolveModel(SETUP_MODEL_ROLE, settings, globalConfig)
  const inheritedModel = resolveModel(SETUP_MODEL_ROLE, {
    ...settings,
    modelOverrides: { ...overrides, [SETUP_MODEL_ROLE]: { ...direct, modelId: null } },
  }, globalConfig)
  const writingProvider = globalConfig.providers.find(p => p.id === resolveProvider('generation', settings, globalConfig))
  const noProviders = globalConfig.providers.filter(p => p.enabled).length === 0

  if (noProviders) {
    return <span className="text-destructive/80">No model provider yet. Add one in Settings → Providers.</span>
  }

  return (
    <div className={cn('min-w-0 flex-1', open && 'basis-full')} data-component-id="story-setup-model-picker">
      <button
        type="button"
        onClick={() => setOpen(o => !o)}
        aria-expanded={open}
        className="inline-flex max-w-full items-center gap-1.5 rounded text-left transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
      >
        <span>Model</span>
        <span className="truncate font-mono text-foreground/75">{currentModel || 'none set'}</span>
        <span aria-hidden className={cn('transition-transform', open && 'rotate-90')}>›</span>
      </button>
      {open && (
        <div className="mt-2 flex flex-col gap-2 sm:flex-row sm:items-center">
          <ProviderSelect
            value={direct.providerId ?? null}
            globalConfig={globalConfig}
            onChange={(id) => mutation.mutate({
              ...overrides,
              [SETUP_MODEL_ROLE]: { ...direct, providerId: id, modelId: null },
            })}
            disabled={disabled || mutation.isPending}
            inheritLabel={writingProvider ? `Same as writing (${writingProvider.name})` : undefined}
            className="sm:w-56 sm:flex-none"
            ariaLabel="Story setup provider"
          />
          <ModelSelect
            className="min-w-0 sm:flex-1"
            ariaLabel="Story setup model"
            providerId={effectiveProviderId}
            value={direct.modelId ?? null}
            inheritedModel={inheritedModel}
            onChange={(modelId) => mutation.mutate({
              ...overrides,
              [SETUP_MODEL_ROLE]: {
                ...direct,
                providerId: modelId ? (direct.providerId ?? effectiveProviderId) : direct.providerId,
                modelId,
              },
            })}
            disabled={disabled || mutation.isPending}
            defaultLabel="Inherit"
          />
        </div>
      )}
      {mutation.isError && (
        <p className="mt-1 text-destructive">Couldn't change the model: {(mutation.error as Error).message}</p>
      )}
    </div>
  )
}

// ── Images ─────────────────────────────────────────────

/** A saved image fragment, shown small. */
export function FragmentImage({ storyId, imageId, alt, className }: {
  storyId: string
  imageId: string
  alt: string
  className?: string
}) {
  const { data } = useQuery({
    queryKey: ['fragment', storyId, imageId],
    queryFn: () => api.fragments.get(storyId, imageId),
    staleTime: 5 * 60_000,
  })
  if (!data?.content?.startsWith('data:image/')) {
    return <div className={cn('bg-muted/40', className)} aria-hidden />
  }
  return <img src={data.content} alt={alt} className={cn('object-cover', className)} />
}

type DrawState =
  | { phase: 'idle' }
  | { phase: 'drawing' }
  | { phase: 'draft'; batch: DraftBatch }
  | { phase: 'keeping'; batch: DraftBatch }
  | { phase: 'error'; message: string }

/**
 * Draw one image for a subject with the configured illustrator, then keep or
 * redraw it. Renders nothing when image generation isn't set up.
 */
export function SetupIllustrator({
  storyId,
  subjectId,
  kind,
  guidance,
  label,
  aspectRatio,
  onKeep,
}: {
  storyId: string
  /** Fragment the image is for; null for the cover. */
  subjectId: string | null
  kind: ImageKind
  guidance?: string
  label: string
  aspectRatio?: string
  /** Called with the kept image fragment. */
  onKeep: (image: Fragment) => Promise<unknown> | void
}) {
  const { data: status } = useImageGenerationStatus()
  const [state, setState] = useState<DrawState>({ phase: 'idle' })
  if (!status?.available) return null

  const ratio = aspectRatio && (status.model?.aspectRatios.length ? status.model.aspectRatios.includes(aspectRatio) : true)
    ? aspectRatio
    : undefined

  const draw = async (previous?: DraftBatch) => {
    setState({ phase: 'drawing' })
    if (previous) void api.images.discardDraft(storyId, previous.id).catch(() => undefined)
    try {
      const result = await api.images.generate(storyId, {
        subjectId,
        kind,
        mode: 'guided',
        ...(guidance ? { guidance } : {}),
        count: 1,
        ...(ratio ? { aspectRatio: ratio } : {}),
      })
      if (!result.batch.images[0]) throw new Error('The illustrator returned no image')
      setState({ phase: 'draft', batch: result.batch })
    } catch (err) {
      setState({ phase: 'error', message: err instanceof Error ? err.message : 'Drawing failed' })
    }
  }

  const keep = async (batch: DraftBatch) => {
    setState({ phase: 'keeping', batch })
    try {
      const kept = await api.images.keepDraft(storyId, batch.id, batch.images[0].key, {
        attachTo: subjectId,
        cover: true,
      })
      await onKeep(kept.image)
      setState({ phase: 'idle' })
    } catch (err) {
      setState({ phase: 'error', message: err instanceof Error ? err.message : 'Could not keep the image' })
    }
  }

  const discard = (batch: DraftBatch) => {
    void api.images.discardDraft(storyId, batch.id).catch(() => undefined)
    setState({ phase: 'idle' })
  }

  const linkClass = 'underline decoration-dotted underline-offset-2 transition-colors hover:text-foreground disabled:opacity-50'

  if (state.phase === 'idle' || state.phase === 'error') {
    return (
      <div className="text-[0.6875rem] text-muted-foreground">
        <button type="button" onClick={() => draw()} className={linkClass}>{label}</button>
        {state.phase === 'error' && <p className="mt-1 text-destructive" role="alert">{state.message}</p>}
      </div>
    )
  }

  if (state.phase === 'drawing') {
    return (
      <p className="inline-flex items-center gap-1.5 text-[0.6875rem] text-muted-foreground" aria-live="polite">
        <Loader2 className="size-3 animate-spin motion-reduce:animate-none" aria-hidden /> Drawing…
      </p>
    )
  }

  const { batch } = state
  const keeping = state.phase === 'keeping'
  return (
    <div className="space-y-1.5" data-component-id="story-setup-draft-image">
      <img
        src={draftImageUrl(storyId, batch.id, batch.images[0].key)}
        alt="Draft image"
        className={cn('max-h-56 w-full rounded-sm border border-border/40 object-contain', keeping && 'opacity-60')}
      />
      <div className="flex gap-3 text-[0.6875rem] text-muted-foreground">
        <button type="button" disabled={keeping} onClick={() => keep(batch)} className={cn(linkClass, 'font-medium text-foreground/85')}>
          {keeping ? 'Keeping…' : 'Keep'}
        </button>
        <button type="button" disabled={keeping} onClick={() => draw(batch)} className={linkClass}>Again</button>
        <button type="button" disabled={keeping} onClick={() => discard(batch)} className={linkClass}>Discard</button>
      </div>
    </div>
  )
}

/** The story's cover, with a way to draw one once there is something to draw. */
export function SetupCover({ storyId }: { storyId: string }) {
  const queryClient = useQueryClient()
  const { data: story } = useStory(storyId)
  const { data: status } = useImageGenerationStatus()
  if (!story) return null
  const hasIdea = story.name !== 'New Story' || Boolean(story.description.trim())
  if (!story.coverImage && (!status?.available || !hasIdea)) return null

  const guidance = `A book cover for "${story.name}". ${story.description} Evocative, no text, title or lettering.`

  return (
    <section aria-label="Cover" className="space-y-2" data-component-id="story-setup-cover">
      {story.coverImage && (
        <img src={story.coverImage} alt={`Cover for ${story.name}`} className="max-h-64 w-full rounded-sm border border-border/40 object-contain" />
      )}
      {hasIdea && (
        <SetupIllustrator
          storyId={storyId}
          subjectId={null}
          kind="free"
          guidance={guidance}
          aspectRatio="2:3"
          label={story.coverImage ? 'Draw a new cover' : 'Draw a cover'}
          onKeep={async (image) => {
            await api.stories.update(storyId, {
              name: story.name,
              description: story.description,
              coverImage: image.content,
            })
            await queryClient.invalidateQueries({ queryKey: ['story', storyId] })
          }}
        />
      )}
    </section>
  )
}
