import { useEffect, useMemo, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, Loader2, PenLine, RotateCcw, Trash2, Maximize2, Minimize2, Settings2 } from 'lucide-react'
import { openSettingsAt } from '@/lib/settings-nav'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import { api } from '@/lib/api'
import { cn } from '@/lib/utils'
import {
  closeIllustrationSheet,
  discardProofBatch,
  keepProof,
  runProofBatch,
  setSheetMode,
  useImageGenerationStatus,
  useIllustrateState,
  type ProofBatch,
  type SheetMode,
} from '@/lib/illustrate'
import { FrameGlyph, PassageQuote, Rosette, framesFor, ratioValue, shortModelName } from './parts'
import { SheetReferences, useReferenceSelection } from './references'

const MAX_COUNT = 4


/**
 * Full-width illustration workspace for Guided and Freeform. The brief sits in
 * a left column beside the passage it illustrates; drafts collect on the right
 * as a proof sheet, newest first, and the writer keeps the ones that belong on
 * the page. Stacks into one column on phones.
 */
export function IllustrationSheet() {
  const sheet = useIllustrateState((s) => s.sheet)
  const open = !!sheet

  return (
    <Sheet open={open} onOpenChange={(next) => { if (!next) closeIllustrationSheet() }}>
      <SheetContent
        side="right"
        className="inset-0 h-full w-full max-w-none gap-0 border-0 p-0 sm:max-w-none"
        data-component-id="illustration-sheet"
      >
        {sheet && <SheetBody key={sheet.fragmentId} storyId={sheet.storyId} fragmentId={sheet.fragmentId} mode={sheet.mode} />}
      </SheetContent>
    </Sheet>
  )
}

function SheetBody({ storyId, fragmentId, mode }: { storyId: string; fragmentId: string; mode: SheetMode }) {
  const queryClient = useQueryClient()
  const { data: status } = useImageGenerationStatus()
  const { data: passage } = useQuery({
    queryKey: ['fragment', storyId, fragmentId],
    queryFn: () => api.fragments.get(storyId, fragmentId),
  })
  const proofs = useIllustrateState((s) => s.proofs[fragmentId]) ?? []
  const { data: story } = useQuery({
    queryKey: ['story', storyId],
    queryFn: () => api.stories.get(storyId),
  })
  const houseStyle = story?.settings.imageStyle?.trim() ?? ''
  const stylePlacement = story?.settings.imageStylePlacement ?? 'end'
  const [useStyle, setUseStyle] = useState(true)

  const model = status?.model ?? null
  const maxReferences = model?.maxReferences ?? 0
  const refs = useReferenceSelection(storyId, fragmentId, maxReferences)
  const frames = useMemo(() => framesFor(model?.aspectRatios), [model])
  const [guidance, setGuidance] = useState('')
  const [prompt, setPrompt] = useState('')
  const [aspect, setAspect] = useState<string>(() => status?.config.defaultAspectRatio ?? '16:9')
  const [count, setCount] = useState<number>(() => status?.config.defaultCount ?? 2)
  const [drafting, setDrafting] = useState(false)
  const [draftError, setDraftError] = useState<string | null>(null)
  const promptRef = useRef<HTMLTextAreaElement>(null)

  // Settle the frame onto one the model accepts once its catalog entry loads.
  useEffect(() => {
    if (frames.length > 0 && !frames.includes(aspect)) {
      const preferred = status?.config.defaultAspectRatio
      setAspect(preferred && frames.includes(preferred) ? preferred : frames[0])
    }
  }, [frames, aspect, status?.config.defaultAspectRatio])

  const running = proofs.some((b) => b.status === 'running')
  const canGenerate = !!status?.available && (mode === 'guided' || prompt.trim().length > 0)

  const generate = () => {
    if (!canGenerate) return
    void runProofBatch(storyId, fragmentId, {
      mode,
      guidance: mode === 'guided' ? guidance : undefined,
      prompt: mode === 'freeform' ? prompt : undefined,
      applyStyle: useStyle,
      referenceIds: maxReferences > 0 ? refs.ids ?? undefined : undefined,
      count,
      aspectRatio: aspect,
    })
  }

  const draftFromPassage = async () => {
    setDrafting(true)
    setDraftError(null)
    try {
      const res = await api.images.draftPrompt(storyId, fragmentId, guidance || undefined)
      setPrompt(res.prompt)
      promptRef.current?.focus()
    } catch (err) {
      setDraftError(err instanceof Error ? err.message : String(err))
    } finally {
      setDrafting(false)
    }
  }

  const editAsFreeform = (batch: ProofBatch) => {
    setPrompt(batch.prompt)
    if (batch.aspectRatio) setAspect(batch.aspectRatio)
    setSheetMode('freeform')
    requestAnimationFrame(() => promptRef.current?.focus())
  }

  const regenerate = (batch: ProofBatch) => {
    void runProofBatch(storyId, fragmentId, {
      mode: batch.mode,
      // Same brief, fresh draws — rewriting it would change two things at once.
      prompt: batch.prompt || undefined,
      guidance: batch.guidance,
      applyStyle: batch.applyStyle,
      referenceIds: batch.referenceIds,
      count: batch.count,
      aspectRatio: batch.aspectRatio,
    })
  }

  const modelLabel = model ? shortModelName(model.name) : status?.config.modelId ?? 'No image model'
  const passageText = passage?.content?.trim() ?? ''

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* Masthead */}
      <header className="flex items-baseline gap-4 border-b border-border/30 px-5 py-4 pr-14 sm:px-8">
        <SheetTitle className="font-display text-[1.75rem] font-normal leading-none tracking-tight">Illustrate</SheetTitle>
        <SheetDescription className="truncate font-mono text-[0.6875rem] text-muted-foreground">{fragmentId}</SheetDescription>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain lg:grid lg:grid-cols-[minmax(22rem,28rem)_1fr] lg:overflow-hidden">
        {/* Brief column */}
        <section className="space-y-6 px-5 py-6 sm:px-8 lg:overflow-y-auto lg:border-r lg:border-border/30" aria-label="Brief">
          {passageText && (
            <PassageQuote text={passageText} />
          )}

          <div role="tablist" aria-label="How to brief the illustrator" className="flex gap-5 border-b border-border/30">
            {(['guided', 'freeform'] as const).map((m) => (
              <button
                key={m}
                role="tab"
                type="button"
                aria-selected={mode === m}
                onClick={() => setSheetMode(m)}
                className={cn(
                  '-mb-px border-b pb-2 font-display text-[1.0625rem] leading-none transition-colors',
                  mode === m
                    ? 'border-foreground/70 text-foreground'
                    : 'border-transparent text-muted-foreground hover:text-foreground/80',
                )}
              >
                {m === 'guided' ? 'Guided' : 'Freeform'}
              </button>
            ))}
          </div>

          {mode === 'guided' ? (
            <div className="space-y-1.5">
              <label htmlFor="illustrate-direction" className="flex items-baseline justify-between text-[0.75rem] font-medium text-foreground/80">
                Direction
                <span className="text-[0.625rem] font-normal text-muted-foreground">optional</span>
              </label>
              <textarea
                id="illustrate-direction"
                value={guidance}
                onChange={(e) => setGuidance(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); generate() } }}
                rows={3}
                placeholder="The moment, the framing, the mood. E.g. close on her hands as she breaks the seal; candlelight only."
                className="w-full resize-y rounded-md border border-border/40 bg-transparent px-3 py-2 font-prose text-[0.9375rem] leading-snug placeholder:text-muted-foreground/60 focus:border-primary/40 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/20"
              />
              <p className="text-[0.6875rem] leading-snug text-muted-foreground">
                The librarian reads this passage and the characters in it, then writes the brief.
              </p>
            </div>
          ) : (
            <div className="space-y-1.5">
              <div className="flex items-baseline justify-between">
                <label htmlFor="illustrate-prompt" className="text-[0.75rem] font-medium text-foreground/80">Prompt</label>
                <button
                  type="button"
                  onClick={draftFromPassage}
                  disabled={drafting}
                  className="inline-flex items-center gap-1 text-[0.6875rem] text-primary/80 transition-colors hover:text-primary disabled:opacity-50"
                >
                  {drafting ? <Loader2 className="size-3 animate-spin motion-reduce:animate-none" /> : <PenLine className="size-3" />}
                  {drafting ? 'Drafting…' : 'Draft from the passage'}
                </button>
              </div>
              <textarea
                id="illustrate-prompt"
                ref={promptRef}
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); generate() } }}
                rows={6}
                placeholder="Describe the whole picture: who is in frame and how they look, the setting, light, medium, mood."
                className="w-full resize-y rounded-md border border-border/40 bg-transparent px-3 py-2 font-prose text-[0.9375rem] leading-snug placeholder:text-muted-foreground/60 focus:border-primary/40 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/20"
              />
              {draftError ? (
                <p className="text-[0.6875rem] text-destructive">{draftError}</p>
              ) : (
                <p className="text-[0.6875rem] leading-snug text-muted-foreground">Sent as written, plus the house style if it's on.</p>
              )}
            </div>
          )}

          <HouseStyleStrip
            style={houseStyle}
            placement={stylePlacement}
            on={useStyle}
            onToggle={setUseStyle}
            onEdit={() => { closeIllustrationSheet(); openSettingsAt('set-images') }}
          />

          {maxReferences > 0 && (
            <SheetReferences
              catalog={refs.catalog}
              loading={refs.loading}
              ids={refs.ids ?? []}
              onChange={refs.setIds}
              max={maxReferences}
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
                    onClick={() => setAspect(f)}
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
              onClick={generate}
              disabled={!canGenerate}
              className="flex w-full items-center justify-center gap-2 rounded-md bg-primary px-4 py-2.5 text-[0.8125rem] font-medium text-primary-foreground shadow-sm shadow-black/10 transition-[background-color,opacity] hover:bg-primary/90 disabled:opacity-40"
              data-component-id="illustration-generate"
            >
              {running && <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" />}
              {count === 1 ? 'Draw one' : `Draw ${count}`}
            </button>
            <button
              type="button"
              onClick={() => { closeIllustrationSheet(); openSettingsAt('set-images') }}
              title="Change the image model in Settings"
              className="mx-auto mt-2 flex items-center gap-1.5 text-[0.6875rem] text-muted-foreground underline decoration-border underline-offset-4 transition-colors hover:text-foreground hover:decoration-foreground/40"
            >
              <Settings2 className="size-3" aria-hidden="true" />
              {modelLabel}
            </button>
          </div>
        </section>

        {/* Proof sheet */}
        <section aria-label="Drafts" className="border-t border-border/30 lg:overflow-y-auto lg:border-t-0">
          {proofs.length === 0 ? (
            <div className="flex min-h-[16rem] flex-col items-center justify-center gap-1 px-8 py-12 text-center lg:h-full">
              <p className="font-display text-xl italic text-foreground/60">Nothing drawn yet.</p>
              <p className="max-w-xs text-[0.75rem] leading-snug text-muted-foreground">Drafts land here. Keep the ones that belong on the page.</p>
            </div>
          ) : (
            proofs.map((batch, i) => (
              <ProofBatchView
                key={batch.id}
                batch={batch}
                number={proofs.length - i}
                onKeep={(key) => keepProof(queryClient, storyId, fragmentId, batch, key).catch(() => {})}
                onRegenerate={() => regenerate(batch)}
                onEdit={() => editAsFreeform(batch)}
                onDiscard={() => discardProofBatch(fragmentId, batch.id)}
              />
            ))
          )}
        </section>
      </div>
    </div>
  )
}

function ProofBatchView({
  batch,
  number,
  onKeep,
  onRegenerate,
  onEdit,
  onDiscard,
}: {
  batch: ProofBatch
  number: number
  onKeep: (key: string) => void
  onRegenerate: () => void
  onEdit: () => void
  onDiscard: () => void
}) {
  const [promptOpen, setPromptOpen] = useState(false)
  const [zoomed, setZoomed] = useState<string | null>(null)
  const ratio = ratioValue(batch.aspectRatio)
  const cols = batch.count === 1
    ? 'grid-cols-1 max-w-3xl'
    : batch.count === 2
      ? 'grid-cols-2'
      : 'grid-cols-2 xl:grid-cols-3'

  return (
    <article className="border-b border-border/20 px-5 py-5 last:border-b-0 sm:px-8">
      <header className="mb-2.5 flex items-baseline justify-between gap-3">
        <h3 className="font-display text-[1.0625rem] leading-none">
          Proof {number}{' '}
          <span className="ml-1.5 font-sans text-[0.625rem] text-muted-foreground">
            {batch.mode === 'guided' ? 'Guided' : 'Freeform'}{batch.aspectRatio ? ` · ${batch.aspectRatio}` : ''}
          </span>
        </h3>
        {batch.status !== 'running' && (
          <div className="flex items-center gap-0.5">
            {batch.status === 'done' && (
              <>
                <IconAction label="Regenerate with the same prompt" onClick={onRegenerate}><RotateCcw className="size-3" /></IconAction>
                <IconAction label="Edit this prompt" onClick={onEdit}><PenLine className="size-3" /></IconAction>
              </>
            )}
            <IconAction label="Discard these drafts" onClick={onDiscard} destructive><Trash2 className="size-3" /></IconAction>
          </div>
        )}
      </header>

      {batch.status === 'running' && (
        <div className={cn('grid gap-2', cols)} aria-busy="true" aria-label="Drawing">
          {Array.from({ length: batch.count }, (_, i) => (
            <div
              key={i}
              className="relative overflow-hidden rounded-md border border-border/30 bg-muted/25"
              style={{ aspectRatio: String(ratio) }}
            >
              <Rosette className="absolute left-1/2 top-1/2 w-[85%] -translate-x-1/2 -translate-y-1/2" />
            </div>
          ))}
          <p className="col-span-full font-display text-[0.9375rem] italic text-muted-foreground">
            {batch.mode === 'guided' && !batch.prompt ? 'Writing the brief, then drawing…' : 'Drawing…'}
          </p>
        </div>
      )}

      {batch.status === 'error' && (
        <div className="rounded-md border border-destructive/20 bg-destructive/[0.04] px-3 py-2.5">
          <p className="text-[0.75rem] text-foreground/80">Nothing came back.</p>
          <p className="mt-0.5 text-[0.6875rem] leading-snug text-muted-foreground">{batch.error}</p>
          <button
            type="button"
            onClick={onRegenerate}
            className="mt-2 inline-flex items-center gap-1.5 text-[0.6875rem] text-foreground/80 hover:text-foreground"
          >
            <RotateCcw className="size-3" /> Try again
          </button>
        </div>
      )}

      {batch.status === 'done' && (
        <>
          <div className={cn('grid gap-2', cols)}>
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
                    src={img.dataUrl}
                    alt={`Draft ${i + 1} of proof ${number}`}
                    className="block w-full object-cover"
                    style={{ aspectRatio: String(ratio) }}
                  />
                  <figcaption className="absolute inset-x-0 bottom-0 flex items-center justify-between gap-1 bg-gradient-to-t from-black/55 to-transparent px-1.5 pb-1.5 pt-6">
                    <button
                      type="button"
                      onClick={() => setZoomed(big ? null : img.key)}
                      aria-label={big ? 'Shrink' : 'Enlarge'}
                      className="rounded p-1 text-white/80 opacity-0 transition-opacity hover:text-white focus-visible:opacity-100 group-hover/proof:opacity-100 pointer-coarse:opacity-100"
                    >
                      {big ? <Minimize2 className="size-3.5" /> : <Maximize2 className="size-3.5" />}
                    </button>
                    {img.keptAs ? (
                      <span className="inline-flex items-center gap-1 rounded-md bg-background/90 px-2 py-1 text-[0.6875rem] font-medium text-primary">
                        <Check className="size-3" /> On the page
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onKeep(img.key)}
                        disabled={img.keeping}
                        className="inline-flex items-center gap-1 rounded-md bg-background/90 px-2 py-1 text-[0.6875rem] font-medium text-foreground shadow-sm transition-colors hover:bg-background disabled:opacity-60"
                      >
                        {img.keeping && <Loader2 className="size-3 animate-spin motion-reduce:animate-none" />}
                        {img.keeping ? 'Keeping…' : 'Keep'}
                      </button>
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
              {batch.styled && (
                <span className="ml-1.5 whitespace-nowrap font-sans text-[0.625rem] not-italic text-muted-foreground/70">+ house style</span>
              )}
              {batch.status === 'done' && !!batch.referenceIds?.length && (
                <span className="ml-1.5 whitespace-nowrap font-sans text-[0.625rem] not-italic text-muted-foreground/70">
                  + {batch.referenceIds.length} {batch.referenceIds.length === 1 ? 'reference' : 'references'}
                </span>
              )}
            </button>
          )}
        </>
      )}
    </article>
  )
}

/**
 * The story's house style as it'll ride along on this run: a quiet switch,
 * the style itself in a clipped italic line, and a way to change it.
 */
function HouseStyleStrip({
  style,
  placement,
  on,
  onToggle,
  onEdit,
}: {
  style: string
  placement: 'start' | 'end'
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
          <input
            type="checkbox"
            checked={on}
            onChange={(e) => onToggle(e.target.checked)}
            className="size-3.5 accent-[var(--primary)]"
          />
          House style
          <span className="text-[0.625rem] font-normal text-muted-foreground">
            {on ? (placement === 'start' ? 'at the start' : 'at the end') : 'off for this run'}
          </span>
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
