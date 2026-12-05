import { useState, useEffect } from 'react'
import { RotateCcw, Unlink, X, BookmarkPlus } from 'lucide-react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { api, type Fragment } from '@/lib/api'
import {
  HEADER_ASPECT_RATIOS,
  HEADER_FADE_MASK,
  parseHeaderAspect,
  parseHeaderFade,
  headerFocalPosition,
  promoteImageRef,
  removeImageRef,
  type HeaderAspectId,
  type HeaderImage,
} from '@/lib/fragment-visuals'
import { Rosette } from '@/components/illustration/parts'

interface ProseImageHeaderProps {
  storyId: string
  fragment: Fragment
  /** Linked images in ref order; the first is the cover. Never empty. */
  images: HeaderImage[]
  /** An Automatic illustration is being drawn for this passage. */
  pending?: boolean
  pendingError?: string
  onRetryPending?: () => void
  onDismissPending?: () => void
}

/**
 * Framed image "plate" shown at the top of a prose passage when it links an
 * image visual ref. The aspect ratio is chosen per-prose via a quiet control
 * that fades in on hover/focus (and stays visible on touch). The choice is
 * persisted to the fragment's `meta.headerAspect`.
 */
export function ProseImageHeader({
  storyId,
  fragment,
  images,
  pending,
  pendingError,
  onRetryPending,
  onDismissPending,
}: ProseImageHeaderProps) {
  const queryClient = useQueryClient()
  // Which image the plate shows. Defaults to the cover; the filmstrip pages it.
  const [shownId, setShownId] = useState<string | null>(null)
  const header = images.find((i) => i.fragmentId === shownId) ?? images[0]
  const isCover = header.fragmentId === images[0].fragmentId
  const hasStrip = images.length > 1 || pending || !!pendingError
  const storedAspect = parseHeaderAspect(fragment.meta)
  const storedFade = parseHeaderFade(fragment.meta)
  const [aspect, setAspect] = useState<HeaderAspectId>(storedAspect)
  const [fade, setFade] = useState(storedFade)

  // Keep local state in step with the persisted values (e.g. edits elsewhere).
  // Keyed on the parsed primitives so meta-object identity churn from unrelated
  // refetches doesn't clobber an in-flight optimistic choice.
  useEffect(() => {
    setAspect(storedAspect)
  }, [storedAspect])
  useEffect(() => {
    setFade(storedFade)
  }, [storedFade])

  const mutation = useMutation({
    mutationFn: (patch: Record<string, unknown>) =>
      api.fragments.update(storyId, fragment.id, {
        name: fragment.name,
        description: fragment.description,
        content: fragment.content,
        sticky: fragment.sticky,
        order: fragment.order,
        placement: fragment.placement,
        meta: { ...fragment.meta, ...patch },
      }),
    // Re-sync from the server whether the save lands or fails, so a failed
    // write rolls the optimistic choice back to the persisted value.
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['fragments', storyId] })
    },
  })

  const option = HEADER_ASPECT_RATIOS.find((o) => o.id === aspect) ?? HEADER_ASPECT_RATIOS[0]
  const focal = headerFocalPosition(header.boundary)
  const maskStyle = fade
    ? { maskImage: HEADER_FADE_MASK, WebkitMaskImage: HEADER_FADE_MASK }
    : undefined

  const chooseAspect = (next: HeaderAspectId) => {
    if (next === aspect) return
    setAspect(next) // optimistic — the plate reshapes immediately
    mutation.mutate({ headerAspect: next })
  }

  const toggleFade = () => {
    const next = !fade
    setFade(next)
    mutation.mutate({ headerFade: next })
  }

  const makeCover = () => {
    mutation.mutate(promoteImageRef(fragment.meta ?? {}, header.fragmentId))
  }

  const unlink = () => {
    setShownId(null)
    mutation.mutate(removeImageRef(fragment.meta ?? {}, header.fragmentId))
  }

  const thumbRatio = option.ratio ?? 3 / 2

  return (
    <div className="mb-4 mt-0.5" data-component-id={`prose-${fragment.id}-plate`}>
    <figure
      className={
        fade
          ? 'group/header relative'
          : 'group/header relative overflow-hidden rounded-lg border border-border/40 bg-muted/20 shadow-sm shadow-black/[0.04]'
      }
    >
      {option.ratio === null ? (
        <img
          src={header.imageUrl}
          alt={header.name}
          loading="lazy"
          className="block w-full h-auto"
          style={maskStyle}
        />
      ) : (
        <img
          src={header.imageUrl}
          alt={header.name}
          loading="lazy"
          className="block w-full object-cover"
          style={{ aspectRatio: String(option.ratio), objectPosition: focal, ...maskStyle }}
        />
      )}

      {/* Display controls — quiet by default, revealed on hover/focus/touch. */}
      <div
        role="group"
        aria-label="Header image display"
        className="absolute right-2 top-2 flex items-center gap-0.5 rounded-lg border border-border/40 bg-background/70 p-0.5 shadow-sm backdrop-blur-md opacity-0 transition-opacity duration-200 group-hover/header:opacity-100 focus-within:opacity-100 pointer-coarse:opacity-100 motion-reduce:transition-none"
      >
        {HEADER_ASPECT_RATIOS.map((o) => {
          const selected = o.id === aspect
          return (
            <button
              key={o.id}
              type="button"
              aria-pressed={selected}
              title={o.title}
              disabled={mutation.isPending}
              onClick={(e) => {
                e.stopPropagation()
                chooseAspect(o.id)
              }}
              className={`rounded-md px-1.5 py-0.5 font-mono text-[0.625rem] leading-none transition-colors disabled:opacity-50 ${
                selected
                  ? 'bg-primary/15 text-primary'
                  : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground'
              }`}
            >
              {o.label}
            </button>
          )
        })}

        <span aria-hidden className="mx-0.5 h-3 w-px bg-border/50" />

        <button
          type="button"
          aria-pressed={fade}
          title="Fade top &amp; bottom edges"
          disabled={mutation.isPending}
          onClick={(e) => {
            e.stopPropagation()
            toggleFade()
          }}
          className={`rounded-md px-1.5 py-0.5 font-mono text-[0.625rem] leading-none transition-colors disabled:opacity-50 ${
            fade
              ? 'bg-primary/15 text-primary'
              : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground'
          }`}
        >
          Fade
        </button>

        <span aria-hidden className="mx-0.5 h-3 w-px bg-border/50" />

        {!isCover && (
          <button
            type="button"
            title="Make this the cover"
            aria-label="Make this the cover"
            disabled={mutation.isPending}
            onClick={(e) => { e.stopPropagation(); makeCover() }}
            className="rounded-md p-1 text-muted-foreground transition-colors hover:bg-accent/60 hover:text-foreground disabled:opacity-50"
          >
            <BookmarkPlus className="size-3" />
          </button>
        )}
        <button
          type="button"
          title="Remove from this passage (the image stays in your library)"
          aria-label="Remove image from this passage"
          disabled={mutation.isPending}
          onClick={(e) => { e.stopPropagation(); unlink() }}
          className="rounded-md p-1 text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive disabled:opacity-50"
        >
          <Unlink className="size-3" />
        </button>
      </div>
    </figure>

    {hasStrip && (
      <div className="mt-2 flex flex-wrap items-center gap-1.5" role="group" aria-label="Images on this passage">
        {images.map((img, i) => {
          const active = img.fragmentId === header.fragmentId
          return (
            <button
              key={img.fragmentId}
              type="button"
              aria-pressed={active}
              title={i === 0 ? `${img.name} (cover)` : img.name}
              onClick={(e) => { e.stopPropagation(); setShownId(img.fragmentId) }}
              className={`relative h-11 overflow-hidden rounded-[5px] transition-[opacity,box-shadow] ${
                active
                  ? 'opacity-100 ring-1 ring-foreground/50 ring-offset-1 ring-offset-background'
                  : 'opacity-60 hover:opacity-100'
              }`}
              style={{ aspectRatio: String(thumbRatio) }}
            >
              <img
                src={img.imageUrl}
                alt=""
                loading="lazy"
                className="h-full w-full object-cover"
                style={{ objectPosition: headerFocalPosition(img.boundary) }}
              />
            </button>
          )
        })}
        {pending && (
          <span
            className="relative inline-flex h-11 items-center justify-center overflow-hidden rounded-[5px] border border-dashed border-border/60 bg-muted/20"
            style={{ aspectRatio: String(thumbRatio) }}
            role="status"
            aria-label="Drawing another illustration"
            title="Drawing another illustration"
          >
            <Rosette className="w-[120%]" />
          </span>
        )}
        {pendingError && (
          <span className="inline-flex items-center gap-1 text-[0.6875rem] text-muted-foreground" role="alert">
            <span className="max-w-[16rem] truncate" title={pendingError}>Couldn't illustrate: {pendingError}</span>
            {onRetryPending && (
              <button type="button" onClick={(e) => { e.stopPropagation(); onRetryPending() }} title="Try again" aria-label="Try again" className="rounded p-1 hover:bg-accent/60 hover:text-foreground">
                <RotateCcw className="size-3" />
              </button>
            )}
            {onDismissPending && (
              <button type="button" onClick={(e) => { e.stopPropagation(); onDismissPending() }} title="Dismiss" aria-label="Dismiss" className="rounded p-1 hover:bg-accent/60 hover:text-foreground">
                <X className="size-3" />
              </button>
            )}
          </span>
        )}
      </div>
    )}
    </div>
  )
}
