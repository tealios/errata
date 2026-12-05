import { useEffect, useMemo, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, ChevronDown, ChevronLeft, ImageUp, Loader2, Plus, X } from 'lucide-react'
import { api, type ReferenceCatalog, type StoryMeta } from '@/lib/api'
import { readImageUrl } from '@/lib/fragment-visuals'
import { ACCEPTED_IMAGE_TYPES, imageFilesFrom, prepareImage } from '@/lib/image-attachments'
import { cn } from '@/lib/utils'
import { shortModelName } from './parts'

export const MAX_STORY_REFERENCES = 8
const STORY_LABEL = 'Style'

// ── Shared ─────────────────────────────────────────────

/** A reference as a small mounted print: square crop, hairline frame, order mark. */
function Print({
  url,
  name,
  order,
  className,
}: {
  url: string
  name: string
  order?: number
  className?: string
}) {
  return (
    <span className={cn('relative block aspect-square overflow-hidden rounded-[5px] bg-muted/30 ring-1 ring-border/50', className)}>
      <img src={url} alt={name} loading="lazy" draggable={false} className="h-full w-full object-cover" />
      {order !== undefined && (
        <span
          aria-hidden="true"
          className="absolute left-1 top-1 min-w-[1.05rem] rounded-[3px] bg-background/85 px-1 text-center font-mono text-[0.5625rem] leading-[1rem] tabular-nums text-foreground/80 shadow-sm shadow-black/10"
        >
          {order}
        </span>
      )}
    </span>
  )
}

function catalogKey(storyId: string, fragmentId?: string) {
  return ['image-references', storyId, fragmentId ?? null] as const
}

export function useReferenceCatalog(storyId: string, fragmentId?: string, enabled = true) {
  return useQuery({
    queryKey: catalogKey(storyId, fragmentId),
    queryFn: () => api.images.references(storyId, fragmentId),
    enabled,
    staleTime: 30_000,
  })
}

/** Image id → the name a reader knows it by: the character, place, or "Style". */
function labelsFor(catalog: ReferenceCatalog | undefined): Map<string, { name: string; url: string }> {
  const map = new Map<string, { name: string; url: string }>()
  if (!catalog) return map
  for (const s of catalog.sources) {
    for (const img of s.images) if (!map.has(img.id)) map.set(img.id, { name: s.name, url: img.url })
  }
  // Story references read as style, whatever else they're linked to.
  for (const img of catalog.story) map.set(img.id, { name: STORY_LABEL, url: img.url })
  return map
}

// ── Illustrate sheet ───────────────────────────────────

/**
 * The run's reference selection. Starts from the same defaults Automatic
 * uses (characters in the passage, then the story's references), cut to what
 * the model takes; resets when the sheet moves to another passage.
 */
export function useReferenceSelection(storyId: string, fragmentId: string, max: number) {
  const { data: catalog, isLoading } = useReferenceCatalog(storyId, fragmentId, max > 0)
  const [ids, setIds] = useState<string[] | null>(null)

  useEffect(() => { setIds(null) }, [fragmentId])
  useEffect(() => {
    if (ids !== null || !catalog) return
    const defaults = [...new Set([...catalog.suggested, ...catalog.story.map((r) => r.id)])]
    setIds(defaults.slice(0, max))
  }, [catalog, ids, max])

  return { catalog, loading: isLoading, ids, setIds }
}

export function SheetReferences({
  catalog,
  loading,
  ids,
  onChange,
  max,
}: {
  catalog: ReferenceCatalog | undefined
  loading: boolean
  ids: string[]
  onChange: (ids: string[]) => void
  max: number
}) {
  const [open, setOpen] = useState(false)
  const labels = useMemo(() => labelsFor(catalog), [catalog])
  const full = ids.length >= max
  const hasAny = !!catalog && (catalog.story.length > 0 || catalog.sources.length > 0)

  const toggle = (id: string) => {
    if (ids.includes(id)) onChange(ids.filter((x) => x !== id))
    else if (!full) onChange([...ids, id])
  }

  const groups = useMemo(() => {
    if (!catalog) return []
    const out: Array<{ key: string; name: string; kind?: string; images: Array<{ id: string; url: string; name: string }> }> = []
    if (catalog.story.length > 0) out.push({ key: 'story', name: 'Story references', images: catalog.story })
    for (const s of catalog.sources) out.push({ key: s.fragmentId, name: s.name, kind: s.type, images: s.images })
    return out
  }, [catalog])

  return (
    <div className="space-y-2" data-component-id="illustration-references">
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-[0.75rem] font-medium text-foreground/80">References</span>
        <span className="flex items-baseline gap-3 text-[0.625rem] text-muted-foreground">
          <span className="tabular-nums">{ids.length} of {max}</span>
          {ids.length > 0 && (
            <button
              type="button"
              onClick={() => onChange([])}
              className="underline decoration-border underline-offset-4 transition-colors hover:text-foreground"
            >
              Clear
            </button>
          )}
        </span>
      </div>

      {loading ? (
        <p className="flex items-center gap-1.5 text-[0.6875rem] text-muted-foreground">
          <Loader2 className="size-3 animate-spin motion-reduce:animate-none" /> Finding images in the story…
        </p>
      ) : ids.length > 0 ? (
        <ol className="grid grid-cols-[repeat(auto-fill,minmax(3.75rem,1fr))] gap-2" aria-label="Reference images, in the order sent">
          {ids.map((id, i) => {
            const ref = labels.get(id)
            if (!ref) return null
            return (
              <li key={id} className="group/ref relative min-w-0">
                <Print url={ref.url} name={ref.name} order={i + 1} />
                <span className="mt-1 block truncate text-[0.625rem] leading-tight text-muted-foreground" title={ref.name}>
                  {ref.name}
                </span>
                <button
                  type="button"
                  onClick={() => toggle(id)}
                  aria-label={`Remove ${ref.name}`}
                  className="absolute right-1 top-1 rounded-[3px] bg-background/85 p-0.5 text-foreground/70 opacity-0 shadow-sm shadow-black/10 transition-opacity hover:text-foreground focus-visible:opacity-100 group-hover/ref:opacity-100 pointer-coarse:opacity-100"
                >
                  <X className="size-3" />
                </button>
              </li>
            )
          })}
        </ol>
      ) : (
        <p className="text-[0.6875rem] leading-snug text-muted-foreground">
          {hasAny ? 'None this run. The prompt alone carries the likeness.' : 'Attach an image to a character or place and it can steer the likeness here.'}
        </p>
      )}

      {hasAny && (
        <div>
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            aria-expanded={open}
            className="inline-flex items-center gap-1 text-[0.6875rem] text-primary/80 transition-colors hover:text-primary"
          >
            <ChevronDown className={cn('size-3 transition-transform duration-200 motion-reduce:transition-none', open && 'rotate-180')} />
            {open ? 'Done choosing' : 'Choose from the story'}
          </button>

          {open && (
            <div className="mt-2 max-h-72 space-y-3 overflow-y-auto overscroll-contain rounded-md border border-border/40 p-3">
              {full && (
                <p className="text-[0.625rem] text-muted-foreground">This model takes {max}. Remove one to swap it.</p>
              )}
              {groups.map((g) => (
                <section key={g.key} aria-label={g.name}>
                  <h4 className="mb-1.5 flex items-baseline gap-2">
                    <span className="truncate font-display text-[0.9375rem] leading-tight text-foreground/85">{g.name}</span>
                    {g.kind && <span className="shrink-0 text-[0.625rem] text-muted-foreground">{g.kind}</span>}
                  </h4>
                  <div className="flex flex-wrap gap-1.5">
                    {g.images.map((img) => {
                      const on = ids.includes(img.id)
                      return (
                        <button
                          key={img.id}
                          type="button"
                          aria-pressed={on}
                          disabled={!on && full}
                          onClick={() => toggle(img.id)}
                          title={img.name}
                          className={cn(
                            'relative size-14 rounded-[6px] p-0.5 transition-[box-shadow,opacity] disabled:opacity-35',
                            on ? 'ring-2 ring-primary/70' : 'ring-1 ring-transparent hover:ring-border',
                          )}
                        >
                          <Print url={img.url} name={img.name} className="ring-0" />
                          {on && (
                            <span className="absolute bottom-1 right-1 rounded-full bg-primary p-0.5 text-primary-foreground shadow-sm shadow-black/20">
                              <Check className="size-2.5" strokeWidth={3} />
                            </span>
                          )}
                        </button>
                      )
                    })}
                  </div>
                </section>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

// ── Settings → Image Generation ────────────────────────

/**
 * The story's own references: palette cards, character sheets, a place.
 * Ordered, because a model that takes fewer keeps the first ones.
 */
export function StoryReferencesCard({
  story,
  maxReferences,
  modelName,
}: {
  story: StoryMeta
  maxReferences: number | null
  modelName: string | null
}) {
  const queryClient = useQueryClient()
  const storyId = story.id
  const saved = story.settings.imageReferences ?? []
  const { data: catalog } = useReferenceCatalog(storyId)
  const [adding, setAdding] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [dragOver, setDragOver] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)

  const { data: media } = useQuery({
    queryKey: ['fragments', storyId, 'image'],
    queryFn: () => api.fragments.list(storyId, 'image'),
    enabled: adding,
  })

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['story', storyId] })
    queryClient.invalidateQueries({ queryKey: ['image-references', storyId] })
  }

  const save = useMutation({
    mutationFn: (imageReferences: string[]) => api.settings.update(storyId, { imageReferences }),
    onMutate: () => setError(null),
    onSuccess: refresh,
    onError: (err) => setError(err instanceof Error ? err.message : String(err)),
  })

  const upload = useMutation({
    mutationFn: async (files: File[]) => {
      for (const file of files) {
        const dataUrl = await prepareImage(file)
        await api.images.uploadReference(storyId, { dataUrl, name: file.name.replace(/\.[a-z0-9]+$/i, '') })
      }
    },
    onMutate: () => setError(null),
    onSettled: () => {
      refresh()
      queryClient.invalidateQueries({ queryKey: ['fragments', storyId] })
    },
    onError: (err) => setError(err instanceof Error ? err.message : String(err)),
  })

  const byId = useMemo(() => new Map((catalog?.story ?? []).map((r) => [r.id, r])), [catalog])
  const shown = saved.map((id) => byId.get(id)).filter((r): r is NonNullable<typeof r> => !!r)
  const room = MAX_STORY_REFERENCES - saved.length
  const busy = save.isPending || upload.isPending

  const pickable = useMemo(
    () => (media ?? [])
      .filter((f) => !f.archived && !saved.includes(f.id))
      .map((f) => ({ id: f.id, name: f.name, url: readImageUrl(f) }))
      .filter((f): f is { id: string; name: string; url: string } => !!f.url),
    [media, saved],
  )

  const addFiles = (files: File[]) => {
    const take = files.slice(0, Math.max(0, room))
    if (take.length > 0) upload.mutate(take)
    else if (files.length > 0) setError(`A story holds up to ${MAX_STORY_REFERENCES} references.`)
  }

  const move = (i: number) => {
    if (i <= 0) return
    const next = [...saved]
    ;[next[i - 1], next[i]] = [next[i], next[i - 1]]
    save.mutate(next)
  }

  const shortName = modelName ? shortModelName(modelName) : 'The current model'
  const modelNote = maxReferences === null
    ? null
    : maxReferences === 0
      ? `${shortName} doesn't take references. They wait until you choose one that does.`
      : `${shortName} takes up to ${maxReferences} per image, passage characters first.`

  return (
    <div
      className={cn('px-3 py-2.5 transition-colors', dragOver && 'bg-primary/[0.04]')}
      onDragOver={(e) => { if (room > 0 && e.dataTransfer.types.includes('Files')) { e.preventDefault(); setDragOver(true) } }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => {
        e.preventDefault()
        setDragOver(false)
        addFiles(imageFilesFrom(e.dataTransfer))
      }}
      data-component-id="story-image-references"
    >
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-[0.75rem] font-medium text-foreground/80">References</span>
        <span className="text-[0.625rem] tabular-nums text-muted-foreground">
          {busy ? 'Saving…' : `${saved.length} of ${MAX_STORY_REFERENCES}`}
        </span>
      </div>
      <p className="mb-2.5 text-[0.6875rem] leading-snug text-muted-foreground">
        Images sent with every illustration: a palette card, a character sheet, a place. Earlier ones win when a model takes fewer.
      </p>

      <ol className="flex flex-wrap gap-2" aria-label="Story reference images, in order">
        {shown.map((ref, i) => (
          <li key={ref.id} className="group/ref relative size-16">
            <Print url={ref.url} name={ref.name} order={i + 1} />
            <span className="absolute inset-x-1 bottom-1 flex justify-between opacity-0 transition-opacity focus-within:opacity-100 group-hover/ref:opacity-100 pointer-coarse:opacity-100">
              {i > 0 ? (
                <button
                  type="button"
                  onClick={() => move(i)}
                  disabled={busy}
                  aria-label={`Move ${ref.name} earlier`}
                  className="rounded-[3px] bg-background/85 p-0.5 text-foreground/70 shadow-sm shadow-black/10 hover:text-foreground"
                >
                  <ChevronLeft className="size-3" />
                </button>
              ) : <span />}
              <button
                type="button"
                onClick={() => save.mutate(saved.filter((id) => id !== ref.id))}
                disabled={busy}
                aria-label={`Remove ${ref.name} from references`}
                className="rounded-[3px] bg-background/85 p-0.5 text-foreground/70 shadow-sm shadow-black/10 hover:text-foreground"
              >
                <X className="size-3" />
              </button>
            </span>
          </li>
        ))}
        {upload.isPending && (
          <li className="flex size-16 items-center justify-center rounded-[5px] ring-1 ring-border/50">
            <Loader2 className="size-4 animate-spin text-muted-foreground motion-reduce:animate-none" />
          </li>
        )}
        {room > 0 && (
          <li>
            <button
              type="button"
              onClick={() => setAdding((v) => !v)}
              aria-expanded={adding}
              aria-label="Add a reference image"
              className={cn(
                'flex size-16 flex-col items-center justify-center gap-1 rounded-[5px] border border-dashed text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground',
                adding ? 'border-primary/50 text-foreground' : 'border-border/70',
              )}
            >
              <Plus className="size-4" />
              <span className="text-[0.5625rem]">Add</span>
            </button>
          </li>
        )}
      </ol>

      {adding && room > 0 && (
        <div className="mt-2.5 space-y-2 rounded-md border border-border/40 p-2.5">
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              disabled={busy}
              className="inline-flex items-center gap-1.5 rounded-md border border-border/50 px-2.5 py-1 text-[0.6875rem] text-foreground/80 transition-colors hover:border-primary/30 hover:bg-primary/[0.04] disabled:opacity-50"
            >
              <ImageUp className="size-3" /> Upload image
            </button>
            <span className="text-[0.625rem] text-muted-foreground">or drop files here</span>
            <input
              ref={fileRef}
              type="file"
              accept={ACCEPTED_IMAGE_TYPES}
              multiple
              hidden
              onChange={(e) => {
                addFiles(Array.from(e.target.files ?? []))
                e.target.value = ''
              }}
            />
          </div>
          {pickable.length > 0 ? (
            <>
              <p className="text-[0.625rem] text-muted-foreground">From this story's images</p>
              <div className="flex max-h-44 flex-wrap gap-1.5 overflow-y-auto overscroll-contain">
                {pickable.map((img) => (
                  <button
                    key={img.id}
                    type="button"
                    onClick={() => save.mutate([...saved, img.id])}
                    disabled={busy}
                    title={img.name}
                    aria-label={`Add ${img.name}`}
                    className="size-12 rounded-[6px] p-0.5 ring-1 ring-transparent transition-shadow hover:ring-primary/40 disabled:opacity-50"
                  >
                    <Print url={img.url} name={img.name} className="ring-0" />
                  </button>
                ))}
              </div>
            </>
          ) : media ? (
            <p className="text-[0.625rem] text-muted-foreground">No other images in this story yet.</p>
          ) : null}
        </div>
      )}

      {error ? (
        <p className="mt-2 text-[0.6875rem] text-destructive" role="alert">{error}</p>
      ) : modelNote && saved.length > 0 ? (
        <p className="mt-2 text-[0.625rem] leading-snug text-muted-foreground">{modelNote}</p>
      ) : null}
    </div>
  )
}
