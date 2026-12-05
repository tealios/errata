import { useEffect, useMemo, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Check,
  ChevronDown,
  ImagePlus,
  Loader2,
  Maximize2,
  Minimize2,
  PenLine,
  RotateCcw,
  Settings2,
  Trash2,
  X,
} from 'lucide-react'
import { api, draftImageUrl, type DraftBatch, type Fragment, type ImageKind } from '@/lib/api'
import { openSettingsAt } from '@/lib/settings-nav'
import { resolveHeaderImages } from '@/lib/fragment-visuals'
import { cn } from '@/lib/utils'
import {
  discardDraft,
  dismissPendingDraw,
  keepDraft,
  retryPendingDraw,
  runDraw,
  updateStudio,
  useIllustrateState,
  useImageDrafts,
  useImageGenerationStatus,
  type DrawRequest,
  type PendingDraw,
  type StudioMode,
} from '@/lib/illustrate'
import { FrameGlyph, Rosette, framesFor, ratioValue, shortModelName } from './parts'
import { SheetReferences, useReferenceSelection } from './references'
import { FragmentPicker, fragmentLabel, useSubjectFragments } from './FragmentPicker'
import { KindGlyph } from './kind-glyphs'

const MAX_COUNT = 4

export const KINDS: Array<{ kind: ImageKind; name: string; line: string; frame: string }> = [
  { kind: 'scene', name: 'Scene', line: 'A moment from a passage', frame: '16:9' },
  { kind: 'portrait', name: 'Portrait', line: 'One character, face and bearing', frame: '4:5' },
  { kind: 'sheet', name: 'Character sheet', line: 'Front, side, back, expressions', frame: '16:9' },
  { kind: 'location', name: 'Location', line: 'A place, established', frame: '16:9' },
  { kind: 'object', name: 'Object', line: 'One thing, clearly seen', frame: '1:1' },
  { kind: 'free', name: 'Anything', line: 'Whatever the brief says', frame: '' },
]

const KIND_NAME = Object.fromEntries(KINDS.map((k) => [k.kind, k.name])) as Record<ImageKind, string>

function defaultKindFor(type: string | undefined): ImageKind {
  if (type === 'prose') return 'scene'
  if (type === 'character') return 'portrait'
  if (type === 'knowledge') return 'location'
  return 'free'
}

function since(iso: string): string {
  const s = (Date.now() - new Date(iso).getTime()) / 1000
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.floor(s / 60)} min ago`
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

/**
 * The image studio: draw portraits, character sheets, places, objects and
 * scenes for any fragment, and keep what works onto that fragment (or any
 * other). Fills the main view beside the left navigation; the brief on the
 * left, saved drafts on the right.
 */
export function ImageStudio({ storyId }: { storyId: string }) {
  const studio = useIllustrateState((s) => s.studio)
  const { data: status, isLoading: statusLoading } = useImageGenerationStatus()

  return (
    <div className="flex h-full min-h-0 flex-col bg-background" data-component-id="image-studio">
      <header className="flex items-center gap-4 border-b border-border/30 py-3 pl-14 pr-3 md:pl-8">
        <h1 className="font-display text-[1.75rem] leading-none tracking-tight">Image Generation</h1>
      </header>

      {statusLoading ? null : !status?.available ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 px-8 text-center">
          <p className="font-display text-2xl italic text-foreground/70">Image generation is off.</p>
          <p className="max-w-sm text-[0.8125rem] leading-snug text-muted-foreground">
            It needs an OpenRouter provider and an image model.
          </p>
          <button
            type="button"
            onClick={() => openSettingsAt('set-images')}
            className="mt-2 rounded-md bg-primary px-4 py-2 text-[0.8125rem] font-medium text-primary-foreground shadow-sm shadow-black/10 hover:bg-primary/90"
          >
            Open settings
          </button>
        </div>
      ) : (
        <StudioBody
          key={`${storyId}:${studio?.nonce ?? 0}`}
          storyId={storyId}
          initialSubjectId={studio?.storyId === storyId ? studio.subjectId : null}
          initialKind={studio?.storyId === storyId ? studio.kind : null}
          initialMode={studio?.storyId === storyId ? studio.mode : 'guided'}
        />
      )}
    </div>
  )
}

function StudioBody({
  storyId,
  initialSubjectId,
  initialKind,
  initialMode,
}: {
  storyId: string
  initialSubjectId: string | null
  initialKind: ImageKind | null
  initialMode: StudioMode
}) {
  const queryClient = useQueryClient()
  const { data: status } = useImageGenerationStatus()
  const { data: fragments } = useSubjectFragments(storyId)
  const { data: media } = useQuery({
    queryKey: ['fragments', storyId, 'image'],
    queryFn: () => api.fragments.list(storyId, 'image'),
  })
  const { data: story } = useQuery({ queryKey: ['story', storyId], queryFn: () => api.stories.get(storyId) })
  const { data: drafts } = useImageDrafts(storyId)
  const pending = useIllustrateState((s) => s.pending).filter((p) => p.storyId === storyId)

  const [subjectId, setSubjectId] = useState<string | null>(initialSubjectId)
  const [picking, setPicking] = useState(false)
  const subject = useMemo(() => fragments?.find((f) => f.id === subjectId) ?? null, [fragments, subjectId])
  const [kind, setKind] = useState<ImageKind | null>(initialKind)
  const [mode, setMode] = useState<StudioMode>(initialMode)
  const effectiveKind = kind ?? defaultKindFor(subject?.type)

  const model = status?.model ?? null
  const frames = useMemo(() => framesFor(model?.aspectRatios), [model])
  const maxReferences = model?.maxReferences ?? 0
  const refs = useReferenceSelection(storyId, subjectId ?? '', maxReferences)
  // Drafts used as references that the catalog can't name (kept to Media only).
  const [draftRefs, setDraftRefs] = useState<Map<string, { name: string; url: string }>>(() => new Map())

  const [guidance, setGuidance] = useState('')
  const [prompt, setPrompt] = useState('')
  const [count, setCountState] = useState<number>(() => status?.config.defaultCount ?? 1)
  // The pick sticks: it becomes the default for every later run, here and in Settings.
  const setCount = (n: number) => {
    setCountState(n)
    if (n === status?.config.defaultCount) return
    queryClient.setQueryData<typeof status>(['image-generation-status'], (prev) =>
      prev ? { ...prev, config: { ...prev.config, defaultCount: n } } : prev)
    void api.images.updateConfig({ defaultCount: n })
      .finally(() => queryClient.invalidateQueries({ queryKey: ['image-generation-status'] }))
  }
  const [aspect, setAspect] = useState<string>(() => status?.config.defaultAspectRatio ?? '16:9')
  const [aspectTouched, setAspectTouched] = useState(false)
  const [useStyle, setUseStyle] = useState(true)
  const [drafting, setDrafting] = useState(false)
  const [draftError, setDraftError] = useState<string | null>(null)
  const [filter, setFilter] = useState<'subject' | 'all'>(initialSubjectId ? 'subject' : 'all')
  const promptRef = useRef<HTMLTextAreaElement>(null)

  const houseStyle = story?.settings.imageStyle?.trim() ?? ''

  // Each kind has a natural frame; follow it until the author picks one.
  useEffect(() => {
    if (frames.length === 0) return
    const wanted = KINDS.find((k) => k.kind === effectiveKind)?.frame || status?.config.defaultAspectRatio
    if (!aspectTouched && wanted && frames.includes(wanted) && wanted !== aspect) setAspect(wanted)
    else if (!frames.includes(aspect)) setAspect(frames.includes(status?.config.defaultAspectRatio ?? '') ? status!.config.defaultAspectRatio : frames[0])
  }, [effectiveKind, frames, aspect, aspectTouched, status?.config.defaultAspectRatio])

  const pickSubject = (f: Fragment | null) => {
    setSubjectId(f?.id ?? null)
    setKind(null)
    setPicking(false)
    setFilter(f ? 'subject' : 'all')
    refs.setIds(null)
    updateStudio({ subjectId: f?.id ?? null, kind: null })
  }

  const fragmentsById = useMemo(() => new Map((fragments ?? []).map((f) => [f.id, f])), [fragments])
  const mediaById = useMemo(() => new Map((media ?? []).map((m) => [m.id, m])), [media])
  const subjectCover = subject ? resolveHeaderImages(subject, mediaById)[0]?.imageUrl ?? null : null
  const subjectName = subject ? fragmentLabel(subject) : null

  const canDraw = !!status?.available && (mode === 'freeform' ? prompt.trim().length > 0 : !!subject || guidance.trim().length > 0)
  const running = pending.some((p) => p.status === 'running')

  const draw = (req?: Partial<DrawRequest>) => {
    if (!req && !canDraw) return
    void runDraw(queryClient, storyId, {
      subjectId,
      kind: effectiveKind,
      mode,
      guidance: mode === 'guided' ? guidance : undefined,
      prompt: mode === 'freeform' ? prompt : undefined,
      applyStyle: useStyle,
      referenceIds: maxReferences > 0 ? refs.ids ?? undefined : undefined,
      count,
      aspectRatio: aspect,
      ...req,
    })
  }

  const draftBrief = async () => {
    setDrafting(true)
    setDraftError(null)
    try {
      const res = await api.images.draftPrompt(storyId, { subjectId, kind: effectiveKind, guidance: guidance || undefined })
      setPrompt(res.prompt)
      promptRef.current?.focus()
    } catch (err) {
      setDraftError(err instanceof Error ? err.message : String(err))
    } finally {
      setDrafting(false)
    }
  }

  const redraw = (b: DraftBatch) => draw({
    subjectId: b.subjectId,
    kind: b.kind,
    mode: b.mode,
    // Same brief, fresh draws — rewriting it would change two things at once.
    prompt: b.prompt,
    guidance: b.guidance,
    applyStyle: b.applyStyle,
    referenceIds: b.referenceIds,
    count: b.count,
    aspectRatio: b.aspectRatio,
  })

  const editBrief = (b: DraftBatch) => {
    setSubjectId(b.subjectId)
    setKind(b.kind)
    setMode('freeform')
    setPrompt(b.prompt)
    if (b.aspectRatio) { setAspect(b.aspectRatio); setAspectTouched(true) }
    requestAnimationFrame(() => promptRef.current?.focus())
  }

  const addDraftToReferences = async (b: DraftBatch, key: string) => {
    const img = b.images.find((i) => i.key === key)
    if (!img) return
    const current = refs.ids ?? []
    if (img.keptAs && current.includes(img.keptAs)) return
    if (current.length >= maxReferences) return
    // A reference has to be a saved image; an unkept draft goes to Media, attached to nothing.
    const id = img.keptAs ?? (await keepDraft(queryClient, storyId, b.id, key, { attachTo: null })).image.id
    const owner = b.subjectId ? fragmentsById.get(b.subjectId) : undefined
    setDraftRefs((m) => new Map(m).set(id, { name: owner ? fragmentLabel(owner) : 'Draft', url: draftImageUrl(storyId, b.id, key) }))
    refs.setIds([...(refs.ids ?? []).filter((x) => x !== id), id])
  }
  const referenceIds = refs.ids ?? []
  const referencesFull = referenceIds.length >= maxReferences

  const shownDrafts = (drafts ?? []).filter((b) => filter === 'all' || b.subjectId === subjectId)
  const shownPending = pending.filter((p) => filter === 'all' || p.request.subjectId === subjectId)
  const modelLabel = model ? shortModelName(model.name) : status?.config.modelId ?? 'No image model'

  return (
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain lg:grid lg:grid-cols-[minmax(22rem,27rem)_1fr] lg:overflow-hidden">
      {/* ── Brief ─────────────────────────────────────── */}
      <section className="space-y-6 px-5 py-6 sm:px-8 lg:overflow-y-auto lg:border-r lg:border-border/30" aria-label="Brief">
        {/* Subject */}
        <div className="space-y-2" data-component-id="image-studio-subject">
          <span className="text-[0.75rem] font-medium text-foreground/80">Subject</span>
          <button
            type="button"
            onClick={() => setPicking((v) => !v)}
            aria-expanded={picking}
            className="group/subject flex w-full items-center gap-3 rounded-md border border-border/40 p-2 text-left transition-colors hover:border-primary/30 hover:bg-primary/[0.03]"
          >
            <span className="relative block size-12 shrink-0 overflow-hidden rounded-[5px] bg-muted/40 ring-1 ring-border/50">
              {subjectCover ? (
                <img src={subjectCover} alt="" className="h-full w-full object-cover" />
              ) : (
                <KindGlyph kind={effectiveKind} className="absolute inset-0 m-auto size-6 text-muted-foreground/70" />
              )}
            </span>
            <span className="min-w-0 flex-1">
              <span className={cn('block truncate font-display text-[1.125rem] leading-tight', !subject && 'italic text-foreground/60')}>
                {subjectName ?? 'Nothing in particular'}
              </span>
              <span className="block truncate text-[0.6875rem] text-muted-foreground">
                {subject ? subject.type : 'Draw from your direction alone; keep to Media'}
              </span>
            </span>
            <ChevronDown className={cn('size-3.5 shrink-0 text-muted-foreground transition-transform', picking && 'rotate-180')} />
          </button>
          {picking && (
            <FragmentPicker
              storyId={storyId}
              label="Choose what to draw"
              noneLabel="Nothing in particular"
              onPick={pickSubject}
              autoFocus
            />
          )}
        </div>

        {/* Kind */}
        <fieldset data-component-id="image-studio-kind">
          <legend className="mb-2 text-[0.75rem] font-medium text-foreground/80">Kind</legend>
          <div className="grid grid-cols-3 gap-1.5">
            {KINDS.map((k) => {
              const on = effectiveKind === k.kind
              return (
                <button
                  key={k.kind}
                  type="button"
                  aria-pressed={on}
                  onClick={() => { setKind(k.kind); setAspectTouched(false); updateStudio({ kind: k.kind }) }}
                  title={k.line}
                  className={cn(
                    'flex flex-col items-center gap-1.5 rounded-md border px-1.5 pb-2 pt-2.5 transition-colors',
                    on
                      ? 'border-primary/50 bg-primary/[0.07] text-primary'
                      : 'border-border/40 text-muted-foreground hover:border-border hover:text-foreground',
                  )}
                >
                  <KindGlyph kind={k.kind} className="size-6" />
                  <span className={cn('text-center text-[0.6875rem] leading-tight', on ? 'text-foreground' : '')}>{k.name}</span>
                </button>
              )
            })}
          </div>
          <p className="mt-1.5 text-[0.6875rem] text-muted-foreground">{KINDS.find((k) => k.kind === effectiveKind)?.line}.</p>
        </fieldset>

        {/* Brief */}
        <div className="space-y-4">
          <div role="tablist" aria-label="How to brief the illustrator" className="flex gap-5 border-b border-border/30">
            {(['guided', 'freeform'] as const).map((m) => (
              <button
                key={m}
                role="tab"
                type="button"
                aria-selected={mode === m}
                onClick={() => { setMode(m); updateStudio({ mode: m }) }}
                className={cn(
                  '-mb-px border-b pb-2 font-display text-[1.0625rem] leading-none transition-colors',
                  mode === m ? 'border-foreground/70 text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground/80',
                )}
              >
                {m === 'guided' ? 'Guided' : 'Freeform'}
              </button>
            ))}
          </div>

          {mode === 'guided' ? (
            <div className="space-y-1.5">
              <label htmlFor="studio-direction" className="flex items-baseline justify-between text-[0.75rem] font-medium text-foreground/80">
                Direction
                <span className="text-[0.625rem] font-normal text-muted-foreground">{subject ? 'optional' : 'required without a subject'}</span>
              </label>
              <textarea
                id="studio-direction"
                value={guidance}
                onChange={(e) => setGuidance(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); draw() } }}
                rows={3}
                placeholder={directionPlaceholder(effectiveKind)}
                className="w-full resize-y rounded-md border border-border/40 bg-transparent px-3 py-2 font-prose text-[0.9375rem] leading-snug placeholder:text-muted-foreground/60 focus:border-primary/40 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/20"
              />
            </div>
          ) : (
            <div className="space-y-1.5">
              <div className="flex items-baseline justify-between">
                <label htmlFor="studio-prompt" className="text-[0.75rem] font-medium text-foreground/80">Prompt</label>
                {(subject || guidance.trim()) && (
                  <button
                    type="button"
                    onClick={draftBrief}
                    disabled={drafting}
                    className="inline-flex items-center gap-1 text-[0.6875rem] text-primary/80 transition-colors hover:text-primary disabled:opacity-50"
                  >
                    {drafting ? <Loader2 className="size-3 animate-spin motion-reduce:animate-none" /> : <PenLine className="size-3" />}
                    {drafting ? 'Drafting…' : subject ? `Draft from ${subject.type === 'prose' ? 'the passage' : subjectName}` : 'Draft from the direction'}
                  </button>
                )}
              </div>
              <textarea
                id="studio-prompt"
                ref={promptRef}
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); draw() } }}
                rows={6}
                placeholder="Describe the whole picture: who or what is in frame and how it looks, the setting, light, medium, mood."
                className="w-full resize-y rounded-md border border-border/40 bg-transparent px-3 py-2 font-prose text-[0.9375rem] leading-snug placeholder:text-muted-foreground/60 focus:border-primary/40 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/20"
              />
              {draftError ? (
                <p className="text-[0.6875rem] text-destructive">{draftError}</p>
              ) : (
                <p className="text-[0.6875rem] leading-snug text-muted-foreground">Sent as written, plus the house style if it's on.</p>
              )}
            </div>
          )}
        </div>

        <HouseStyleStrip
          style={houseStyle}
          on={useStyle}
          onToggle={setUseStyle}
          onEdit={() => openSettingsAt('set-images')}
        />

        {maxReferences > 0 && (
          <SheetReferences
            catalog={refs.catalog}
            loading={refs.loading}
            ids={refs.ids ?? []}
            onChange={refs.setIds}
            max={maxReferences}
            extra={draftRefs}
          />
        )}

        {/* Frame + count */}
        <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
          <fieldset>
            <legend className="mb-1.5 text-[0.75rem] font-medium text-foreground/80">Frame</legend>
            <div className="flex flex-wrap gap-0.5">
              {frames.map((f) => (
                <button
                  key={f}
                  type="button"
                  aria-pressed={aspect === f}
                  onClick={() => { setAspect(f); setAspectTouched(true) }}
                  title={`Frame ${f}`}
                  className={cn(
                    'flex w-11 flex-col items-center gap-1 rounded-md px-1 pb-1 pt-1.5 transition-colors',
                    aspect === f ? 'bg-primary/10 text-primary' : 'text-muted-foreground hover:bg-accent/50 hover:text-foreground',
                  )}
                >
                  <FrameGlyph aspect={f} />
                  <span className="font-mono text-[0.5625rem] leading-none tabular-nums">{f}</span>
                </button>
              ))}
            </div>
          </fieldset>

          <fieldset>
            <legend className="mb-1.5 text-[0.75rem] font-medium text-foreground/80">Drafts</legend>
            <div className="flex rounded-md border border-border/40 p-0.5">
              {Array.from({ length: MAX_COUNT }, (_, i) => i + 1).map((n) => (
                <button
                  key={n}
                  type="button"
                  aria-pressed={count === n}
                  onClick={() => setCount(n)}
                  className={cn(
                    'size-7 rounded-[5px] font-display text-[1rem] leading-none tabular-nums transition-colors',
                    count === n ? 'bg-foreground/[0.08] text-foreground' : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  {n}
                </button>
              ))}
            </div>
          </fieldset>
        </div>

        <div>
          <button
            type="button"
            onClick={() => draw()}
            disabled={!canDraw}
            className="flex w-full items-center justify-center gap-2 rounded-md bg-primary px-4 py-2.5 text-[0.8125rem] font-medium text-primary-foreground shadow-sm shadow-black/10 transition-[background-color,opacity] hover:bg-primary/90 disabled:opacity-40"
            data-component-id="image-studio-draw"
          >
            {running && <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" />}
            Generate
          </button>
          <button
            type="button"
            onClick={() => openSettingsAt('set-images')}
            title="Change the image model in Settings"
            className="mx-auto mt-2 flex items-center gap-1.5 text-[0.6875rem] text-muted-foreground underline decoration-border underline-offset-4 transition-colors hover:text-foreground hover:decoration-foreground/40"
          >
            <Settings2 className="size-3" aria-hidden="true" />
            {modelLabel}
          </button>
        </div>
      </section>

      {/* ── Drafts ────────────────────────────────────── */}
      <section aria-label="Drafts" className="border-t border-border/30 lg:overflow-y-auto lg:border-t-0">
        <div className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-border/20 bg-background/95 px-5 py-2.5 backdrop-blur-sm sm:px-8">
          <h2 className="font-display text-[1.25rem] leading-none">Drafts</h2>
          {subject && (
            <div className="flex rounded-md border border-border/40 p-0.5 text-[0.6875rem]" role="group" aria-label="Which drafts to show">
              {(['subject', 'all'] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  aria-pressed={filter === f}
                  onClick={() => setFilter(f)}
                  className={cn(
                    'max-w-[12rem] truncate rounded-[5px] px-2.5 py-1 transition-colors',
                    filter === f ? 'bg-foreground/[0.08] text-foreground' : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  {f === 'subject' ? subjectName : 'All'}
                </button>
              ))}
            </div>
          )}
        </div>

        {shownPending.map((p) => (
          <PendingDrawView
            key={p.id}
            draw={p}
            subjectName={p.request.subjectId ? fragmentLabel(fragmentsById.get(p.request.subjectId) ?? { name: '', content: '', id: p.request.subjectId, type: '' }) : null}
            onRetry={() => retryPendingDraw(queryClient, p.id)}
            onDismiss={() => dismissPendingDraw(p.id)}
          />
        ))}

        {shownDrafts.length === 0 && shownPending.length === 0 ? (
          <div className="flex min-h-[16rem] flex-col items-center justify-center gap-1 px-8 py-12 text-center lg:h-[calc(100%-3.25rem)]">
            <p className="font-display text-xl italic text-foreground/60">Nothing drawn yet.</p>
            <p className="max-w-xs text-[0.75rem] leading-snug text-muted-foreground">
              {filter === 'subject' && subjectName
                ? `Drafts of ${subjectName} land here. Keep the ones that belong on the page.`
                : 'Drafts land here and stay until you keep or discard them.'}
            </p>
          </div>
        ) : (
          shownDrafts.map((b) => (
            <DraftBatchView
              key={b.id}
              storyId={storyId}
              batch={b}
              subject={b.subjectId ? fragmentsById.get(b.subjectId) ?? null : null}
              fragmentsById={fragmentsById}
              onRedraw={() => redraw(b)}
              onEdit={() => editBrief(b)}
              onDiscard={() => void discardDraft(queryClient, storyId, b.id)}
              references={maxReferences > 0 ? { ids: referenceIds, full: referencesFull, max: maxReferences, onAdd: (key) => addDraftToReferences(b, key) } : null}
            />
          ))
        )}
      </section>
    </div>
  )
}

function directionPlaceholder(kind: ImageKind): string {
  switch (kind) {
    case 'portrait': return 'Mood, age, wardrobe, light. E.g. older, travel-worn, lit by a low fire.'
    case 'sheet': return 'Outfit and props to show. E.g. winter gear, the satchel, the brass compass.'
    case 'location': return 'Season, hour, vantage. E.g. from the river at dusk, fog in the arches.'
    case 'object': return 'Material, wear, setting. E.g. tarnished, on a velvet cloth, raking light.'
    case 'scene': return 'The moment, the framing, the mood. E.g. close on her hands as she breaks the seal.'
    default: return 'What to draw, and how it should feel.'
  }
}

// ── Draft views ────────────────────────────────────────

function gridCols(count: number) {
  return count === 1 ? 'grid-cols-1 max-w-3xl' : count === 2 ? 'grid-cols-2' : 'grid-cols-2 xl:grid-cols-3'
}

function BatchHeading({ kind, subjectName, meta }: { kind: ImageKind; subjectName: string | null; meta: string }) {
  return (
    <h3 className="flex min-w-0 items-baseline gap-2">
      <KindGlyph kind={kind} className="size-3.5 shrink-0 self-center text-muted-foreground" />
      <span className="truncate font-display text-[1.0625rem] leading-tight">
        {subjectName ?? 'Untitled'}
        <span className="text-muted-foreground"> · {KIND_NAME[kind].toLowerCase()}</span>
      </span>
      <span className="shrink-0 font-sans text-[0.625rem] text-muted-foreground">{meta}</span>
    </h3>
  )
}

function PendingDrawView({
  draw,
  subjectName,
  onRetry,
  onDismiss,
}: {
  draw: PendingDraw
  subjectName: string | null
  onRetry: () => void
  onDismiss: () => void
}) {
  const ratio = ratioValue(draw.request.aspectRatio)
  return (
    <article className="border-b border-border/20 px-5 py-5 sm:px-8">
      <header className="mb-2.5 flex items-baseline justify-between gap-3">
        <BatchHeading kind={draw.request.kind} subjectName={subjectName} meta={draw.status === 'running' ? 'drawing' : 'failed'} />
      </header>
      {draw.status === 'running' ? (
        <div className={cn('grid gap-2', gridCols(draw.request.count))} aria-busy="true" aria-label="Drawing">
          {Array.from({ length: draw.request.count }, (_, i) => (
            <div key={i} className="relative overflow-hidden rounded-md border border-border/30 bg-muted/25" style={{ aspectRatio: String(ratio) }}>
              <Rosette className="absolute left-1/2 top-1/2 w-[85%] -translate-x-1/2 -translate-y-1/2" />
            </div>
          ))}
          <p className="col-span-full font-display text-[0.9375rem] italic text-muted-foreground">
            {draw.request.mode === 'guided' && !draw.request.prompt ? 'Writing the brief, then drawing…' : 'Drawing…'}
          </p>
        </div>
      ) : (
        <div className="rounded-md border border-destructive/20 bg-destructive/[0.04] px-3 py-2.5">
          <p className="text-[0.75rem] text-foreground/80">Nothing came back.</p>
          <p className="mt-0.5 text-[0.6875rem] leading-snug text-muted-foreground">{draw.error}</p>
          <div className="mt-2 flex gap-3">
            <button type="button" onClick={onRetry} className="inline-flex items-center gap-1.5 text-[0.6875rem] text-foreground/80 hover:text-foreground">
              <RotateCcw className="size-3" /> Try again
            </button>
            <button type="button" onClick={onDismiss} className="inline-flex items-center gap-1.5 text-[0.6875rem] text-muted-foreground hover:text-foreground">
              <X className="size-3" /> Dismiss
            </button>
          </div>
        </div>
      )}
    </article>
  )
}

function DraftBatchView({
  storyId,
  batch,
  subject,
  fragmentsById,
  onRedraw,
  onEdit,
  onDiscard,
  references,
}: {
  storyId: string
  batch: DraftBatch
  subject: Fragment | null
  fragmentsById: Map<string, Fragment>
  onRedraw: () => void
  onEdit: () => void
  onDiscard: () => void
  /** This run's references, when the model takes any. */
  references: { ids: string[]; full: boolean; max: number; onAdd: (key: string) => Promise<void> } | null
}) {
  const [promptOpen, setPromptOpen] = useState(false)
  const [zoomed, setZoomed] = useState<string | null>(null)
  const ratio = ratioValue(batch.aspectRatio)
  const subjectName = subject ? fragmentLabel(subject) : null
  const meta = [batch.mode === 'guided' ? 'Guided' : 'Freeform', batch.aspectRatio, since(batch.createdAt)].filter(Boolean).join(' · ')

  return (
    <article className="border-b border-border/20 px-5 py-5 last:border-b-0 sm:px-8" data-component-id="image-studio-batch">
      <header className="mb-2.5 flex items-center justify-between gap-3">
        <BatchHeading kind={batch.kind} subjectName={subjectName} meta={meta} />
        <div className="flex shrink-0 items-center gap-0.5">
          <IconAction label="Draw again from the same brief" onClick={onRedraw}><RotateCcw className="size-3" /></IconAction>
          <IconAction label="Edit this brief" onClick={onEdit}><PenLine className="size-3" /></IconAction>
          <IconAction label="Discard these drafts" onClick={onDiscard} destructive><Trash2 className="size-3" /></IconAction>
        </div>
      </header>

      <div className={cn('grid gap-2', gridCols(batch.count))}>
        {batch.images.map((img, i) => {
          const big = zoomed === img.key
          return (
            <figure
              key={img.key}
              className={cn(
                'group/proof relative overflow-hidden rounded-md border bg-muted/20',
                img.keptAs ? 'border-primary/50' : 'border-border/30',
                big && 'col-span-full',
              )}
            >
              <img
                src={draftImageUrl(storyId, batch.id, img.key)}
                alt={`Draft ${i + 1}${subjectName ? ` of ${subjectName}` : ''}`}
                loading="lazy"
                className="block w-full object-cover"
                style={{ aspectRatio: String(ratio) }}
              />
              <figcaption className="absolute inset-x-0 bottom-0 flex items-center justify-between gap-1 bg-gradient-to-t from-black/55 to-transparent px-1.5 pb-1.5 pt-8">
                <span className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setZoomed(big ? null : img.key)}
                    aria-label={big ? 'Shrink' : 'Enlarge'}
                    className="rounded p-1 text-white/80 opacity-0 transition-opacity hover:text-white focus-visible:opacity-100 group-hover/proof:opacity-100 pointer-coarse:opacity-100"
                  >
                    {big ? <Minimize2 className="size-3.5" /> : <Maximize2 className="size-3.5" />}
                  </button>
                  {references && (
                    <AddReferenceButton
                      inUse={!!img.keptAs && references.ids.includes(img.keptAs)}
                      full={references.full}
                      max={references.max}
                      onAdd={() => references.onAdd(img.key)}
                    />
                  )}
                </span>
                {img.keptAs ? (
                  <span className="inline-flex max-w-[70%] items-center gap-1 rounded-md bg-background/90 px-2 py-1 text-[0.6875rem] font-medium text-primary">
                    <Check className="size-3 shrink-0" />
                    <span className="truncate">
                      {img.attachedTo ? `On ${fragmentLabel(fragmentsById.get(img.attachedTo) ?? { name: '', content: '', id: img.attachedTo, type: '' })}` : 'In Media'}
                    </span>
                  </span>
                ) : (
                  <KeepControl storyId={storyId} batch={batch} imageKey={img.key} subject={subject} />
                )}
              </figcaption>
            </figure>
          )
        })}
        {batch.images.length < batch.count && (
          <p className="col-span-full text-[0.6875rem] text-muted-foreground">
            {batch.count - batch.images.length} of {batch.count} didn't come back.
          </p>
        )}
      </div>

      {batch.prompt && (
        <button
          type="button"
          onClick={() => setPromptOpen((v) => !v)}
          aria-expanded={promptOpen}
          className={cn(
            'mt-3 block w-full max-w-prose text-left font-prose text-[0.8125rem] italic leading-snug text-muted-foreground transition-colors hover:text-foreground/75',
            !promptOpen && 'line-clamp-2',
          )}
          title={promptOpen ? 'Collapse prompt' : 'Show the full prompt'}
        >
          {batch.prompt}
          {batch.styled && <span className="ml-1.5 whitespace-nowrap font-sans text-[0.625rem] not-italic text-muted-foreground/70">+ house style</span>}
          {batch.referenceIds.length > 0 && (
            <span className="ml-1.5 whitespace-nowrap font-sans text-[0.625rem] not-italic text-muted-foreground/70">
              + {batch.referenceIds.length} {batch.referenceIds.length === 1 ? 'reference' : 'references'}
            </span>
          )}
        </button>
      )}
    </article>
  )
}

/** Puts a draft into this run's references, keeping it to Media first if it isn't kept. */
function AddReferenceButton({
  inUse,
  full,
  max,
  onAdd,
}: {
  inUse: boolean
  full: boolean
  max: number
  onAdd: () => Promise<void>
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  if (inUse) {
    return (
      <span className="inline-flex items-center gap-1 rounded-md bg-background/90 px-2 py-1 text-[0.6875rem] font-medium text-primary">
        <Check className="size-3" /> In references
      </span>
    )
  }

  const add = async () => {
    setBusy(true)
    setError(null)
    try {
      await onAdd()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <button
      type="button"
      onClick={add}
      disabled={busy || full}
      title={error ?? (full ? `This model takes ${max} references. Remove one first.` : 'Use when generating next')}
      className={cn(
        'inline-flex items-center gap-1 rounded-md bg-background/90 px-2 py-1 text-[0.6875rem] font-medium shadow-sm transition-[opacity,background-color] hover:bg-background disabled:opacity-60',
        error ? 'text-destructive' : 'text-foreground',
        !busy && !error && 'opacity-0 focus-visible:opacity-100 group-hover/proof:opacity-100 pointer-coarse:opacity-100',
      )}
    >
      {busy ? <Loader2 className="size-3 animate-spin motion-reduce:animate-none" /> : <ImagePlus className="size-3" />}
      {error ? 'Not added' : 'Add to references'}
    </button>
  )
}

/**
 * Keep: one press puts it on the subject. The chevron offers the rest —
 * make it the cover, put it on another fragment, or keep it in Media only.
 */
function KeepControl({
  storyId,
  batch,
  imageKey,
  subject,
}: {
  storyId: string
  batch: DraftBatch
  imageKey: string
  subject: Fragment | null
}) {
  const queryClient = useQueryClient()
  const [menu, setMenu] = useState<'closed' | 'options' | 'pick'>('closed')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  const subjectName = subject ? fragmentLabel(subject) : null

  useEffect(() => {
    if (menu === 'closed') return
    const onDown = (e: PointerEvent) => { if (!rootRef.current?.contains(e.target as Node)) setMenu('closed') }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenu('closed') }
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('pointerdown', onDown); document.removeEventListener('keydown', onKey) }
  }, [menu])

  const keep = async (opts: { attachTo?: string | null; cover?: boolean }) => {
    setMenu('closed')
    setBusy(true)
    setError(null)
    try {
      await keepDraft(queryClient, storyId, batch.id, imageKey, opts)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const primaryLabel = busy ? 'Keeping…' : subject ? 'Keep' : 'Keep to Media'

  return (
    <div ref={rootRef} className="relative flex items-center">
      {error && (
        <span className="mr-1.5 max-w-[10rem] truncate rounded bg-background/90 px-1.5 py-0.5 text-[0.625rem] text-destructive" title={error}>{error}</span>
      )}
      <div className="flex overflow-hidden rounded-md bg-background/90 shadow-sm">
        <button
          type="button"
          onClick={() => keep({})}
          disabled={busy}
          title={subject ? `Keep and attach to ${subjectName}` : 'Keep in Media'}
          className="inline-flex items-center gap-1 px-2 py-1 text-[0.6875rem] font-medium text-foreground transition-colors hover:bg-background disabled:opacity-60"
        >
          {busy && <Loader2 className="size-3 animate-spin motion-reduce:animate-none" />}
          {primaryLabel}
        </button>
        <button
          type="button"
          onClick={() => setMenu((m) => (m === 'closed' ? 'options' : 'closed'))}
          disabled={busy}
          aria-label="More ways to keep"
          aria-expanded={menu !== 'closed'}
          className="border-l border-border/40 px-1 text-foreground/70 transition-colors hover:bg-background hover:text-foreground disabled:opacity-60"
        >
          <ChevronDown className="size-3" />
        </button>
      </div>

      {menu === 'options' && (
        <div role="menu" className="absolute bottom-full right-0 z-20 mb-1.5 w-56 overflow-hidden rounded-md border border-border/60 bg-popover py-1 text-popover-foreground shadow-[0_8px_24px_-8px_rgb(0_0_0/0.35)]">
          {subject && (
            <MenuItem onClick={() => keep({ cover: true })}>Make it {subjectName}'s cover</MenuItem>
          )}
          <MenuItem onClick={() => setMenu('pick')}>Attach to another fragment…</MenuItem>
          <MenuItem onClick={() => keep({ attachTo: null })}>Keep in Media only</MenuItem>
        </div>
      )}
      {menu === 'pick' && (
        <div className="absolute bottom-full right-0 z-20 mb-1.5 w-72">
          <FragmentPicker
            storyId={storyId}
            label="Attach to"
            exclude={subject ? [subject.id] : undefined}
            onPick={(f) => { if (f) void keep({ attachTo: f.id }) }}
            autoFocus
            className="shadow-[0_8px_24px_-8px_rgb(0_0_0/0.35)]"
          />
        </div>
      )}
    </div>
  )
}

function MenuItem({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      role="menuitem"
      onClick={onClick}
      className="block w-full px-3 py-1.5 text-left text-[0.75rem] text-foreground/85 transition-colors hover:bg-accent/70 focus-visible:bg-accent/70 focus-visible:outline-none"
    >
      {children}
    </button>
  )
}

/**
 * The story's house style as it'll ride along on this run: a quiet switch,
 * the style itself in a clipped italic line, and a way to change it.
 */
function HouseStyleStrip({
  style,
  on,
  onToggle,
  onEdit,
}: {
  style: string
  on: boolean
  onToggle: (on: boolean) => void
  onEdit: () => void
}) {
  if (!style) {
    return (
      <button
        type="button"
        onClick={onEdit}
        className="text-[0.6875rem] text-muted-foreground underline decoration-border underline-offset-4 transition-colors hover:text-foreground hover:decoration-foreground/40"
      >
        Set a house style for this story
      </button>
    )
  }
  return (
    <div className="space-y-1.5" data-component-id="illustration-house-style">
      <div className="flex items-center justify-between gap-3">
        <label className="flex cursor-pointer items-center gap-2 text-[0.75rem] font-medium text-foreground/80">
          <input type="checkbox" checked={on} onChange={(e) => onToggle(e.target.checked)} className="size-3.5 accent-[var(--primary)]" />
          House style
        </label>
        <button
          type="button"
          onClick={onEdit}
          className="text-[0.6875rem] text-muted-foreground underline decoration-border underline-offset-4 transition-colors hover:text-foreground hover:decoration-foreground/40"
        >
          Edit
        </button>
      </div>
      <p
        className={cn(
          'line-clamp-2 font-prose text-[0.875rem] italic leading-snug transition-opacity',
          on ? 'text-foreground/70' : 'text-muted-foreground/50 line-through decoration-muted-foreground/30',
        )}
        title={style}
      >
        {style}
      </p>
    </div>
  )
}

function IconAction({
  label,
  onClick,
  destructive,
  children,
}: {
  label: string
  onClick: () => void
  destructive?: boolean
  children: React.ReactNode
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={label}
      aria-label={label}
      className={cn(
        'rounded-md p-1.5 text-muted-foreground transition-colors',
        destructive ? 'hover:bg-destructive/10 hover:text-destructive' : 'hover:bg-accent/60 hover:text-foreground',
      )}
    >
      {children}
    </button>
  )
}
