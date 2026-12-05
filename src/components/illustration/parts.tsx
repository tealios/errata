import { useMemo } from 'react'
import { RotateCcw, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import { StreamMarkdown } from '@/components/ui/stream-markdown'

// ── Aspect helpers ─────────────────────────────────────

/** Frames the panel offers, widest first. Filtered to what the model accepts. */
export const FRAME_CHOICES = ['21:9', '16:9', '3:2', '4:3', '1:1', '4:5', '2:3', '9:16'] as const

export function ratioValue(aspect?: string | null): number {
  if (!aspect) return 16 / 9
  const [w, h] = aspect.split(':').map(Number)
  return w > 0 && h > 0 ? w / h : 16 / 9
}

export function framesFor(modelRatios: string[] | undefined): string[] {
  if (!modelRatios || modelRatios.length === 0) return [...FRAME_CHOICES.slice(0, 5)]
  const offered = FRAME_CHOICES.filter((f) => modelRatios.includes(f))
  return offered.length > 0 ? offered : modelRatios.slice(0, 6)
}

/** "Google: Nano Banana 2 Lite (Gemini 3.1 Flash Lite Image)" → "Nano Banana 2 Lite" */
export function shortModelName(name: string): string {
  return name.replace(/^[^:]{1,40}:\s*/, '').replace(/\s*\([^)]*\)\s*$/, '').trim() || name
}

// ── Guilloche rosette ──────────────────────────────────
// The engraved rosette from a banknote's corner: the app's "work is
// happening" ornament. Each ring is its own <svg> so the rotation animates a
// composited box, never inner SVG nodes (Firefox repaints those per frame).

function hypotrochoid(R: number, r: number, d: number, scale: number, steps = 720): string {
  const k = (R - r) / r
  // Close the curve: lcm-based turn count for integer R, r.
  const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b))
  const turns = r / gcd(R, r)
  const total = Math.PI * 2 * turns
  let path = ''
  for (let i = 0; i <= steps; i++) {
    const t = (i / steps) * total
    const x = ((R - r) * Math.cos(t) + d * Math.cos(k * t)) * scale
    const y = ((R - r) * Math.sin(t) - d * Math.sin(k * t)) * scale
    path += `${i === 0 ? 'M' : 'L'}${x.toFixed(2)} ${y.toFixed(2)}`
  }
  return `${path}Z`
}

const RINGS = [
  { R: 11, r: 7, d: 6, scale: 9.5, dur: 90, rev: false, opacity: 0.32 },
  { R: 13, r: 5, d: 4.2, scale: 8.4, dur: 120, rev: true, opacity: 0.22 },
  { R: 9, r: 4, d: 6.5, scale: 6.2, dur: 70, rev: false, opacity: 0.18 },
]

export function Rosette({ className }: { className?: string }) {
  const paths = useMemo(() => RINGS.map((g) => hypotrochoid(g.R, g.r, g.d, g.scale)), [])
  return (
    <div className={cn('pointer-events-none relative aspect-square', className)} aria-hidden="true">
      {RINGS.map((g, i) => (
        <svg
          key={i}
          viewBox="-110 -110 220 220"
          className={cn('absolute inset-0 h-full w-full', g.rev ? 'animate-guilloche-reverse' : 'animate-guilloche')}
          style={{ animationDuration: `${g.dur}s` }}
        >
          <path d={paths[i]} fill="none" stroke="var(--primary)" strokeWidth="0.45" strokeOpacity={g.opacity} />
        </svg>
      ))}
    </div>
  )
}

// ── Frame glyph ────────────────────────────────────────
// The aspect ratio drawn as the frame itself, so 21:9 reads as wide at a glance.

export function FrameGlyph({ aspect, className }: { aspect: string; className?: string }) {
  const r = ratioValue(aspect)
  const box = 18
  const w = r >= 1 ? box : box * r
  const h = r >= 1 ? box / r : box
  return (
    <svg viewBox={`0 0 ${box} ${box}`} className={cn('size-[18px]', className)} aria-hidden="true">
      <rect
        x={(box - w) / 2 + 0.5}
        y={(box - h) / 2 + 0.5}
        width={w - 1}
        height={h - 1}
        rx="1.2"
        fill="currentColor"
        fillOpacity="0.08"
        stroke="currentColor"
        strokeWidth="1"
      />
    </svg>
  )
}

// ── Passage quote ──────────────────────────────────────
// The passage being illustrated, rendered as markdown like the prose chain.
// The quote is italic, so emphasis inside it flips back to roman.

export function PassageQuote({ text, className }: { text: string; className?: string }) {
  return (
    <blockquote
      className={cn(
        'max-h-56 overflow-y-auto font-prose text-[0.9375rem] italic leading-relaxed text-foreground/70 [&_em]:not-italic',
        className,
      )}
    >
      <StreamMarkdown content={text} />
    </blockquote>
  )
}

// ── Pending plate (Automatic) ──────────────────────────

export function PendingPlate({
  aspect,
  error,
  onRetry,
  onDismiss,
}: {
  aspect?: string
  error?: string
  onRetry?: () => void
  onDismiss?: () => void
}) {
  return (
    <figure
      className="relative mb-4 mt-0.5 overflow-hidden rounded-lg border border-border/40 bg-muted/20"
      style={{ aspectRatio: String(ratioValue(aspect)) }}
      aria-live="polite"
      aria-busy={!error}
      data-component-id="illustration-pending"
    >
      {!error && <Rosette className="absolute left-1/2 top-1/2 w-[min(70%,22rem)] -translate-x-1/2 -translate-y-1/2" />}
      <figcaption className="absolute inset-0 flex flex-col items-center justify-center gap-1 px-6 text-center">
        {error ? (
          <>
            <p className="font-display text-lg leading-tight text-foreground/80">This one didn't take.</p>
            <p className="max-w-sm text-[0.6875rem] leading-snug text-muted-foreground">{error}</p>
            <div className="mt-2 flex items-center gap-1">
              {onRetry && (
                <button
                  type="button"
                  onClick={onRetry}
                  className="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[0.6875rem] text-foreground/80 transition-colors hover:bg-accent/60"
                >
                  <RotateCcw className="size-3" /> Try again
                </button>
              )}
              {onDismiss && (
                <button
                  type="button"
                  onClick={onDismiss}
                  className="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[0.6875rem] text-muted-foreground transition-colors hover:bg-accent/60 hover:text-foreground"
                >
                  <X className="size-3" /> Dismiss
                </button>
              )}
            </div>
          </>
        ) : (
          <>
            <p className="font-display text-lg italic leading-tight text-foreground/75">Sketching the scene…</p>
            <p className="text-[0.6875rem] text-muted-foreground">The librarian is briefing the illustrator.</p>
          </>
        )}
      </figcaption>
    </figure>
  )
}
