import type { ImageKind } from '@/lib/api'
import { cn } from '@/lib/utils'

/**
 * One small engraving per kind of image, drawn in the same hairline as the
 * frame glyphs: a landscape for a scene, a bust for a portrait, three
 * turnaround figures for a sheet, an arch for a place, a key for an object,
 * a nib for anything.
 */
export function KindGlyph({ kind, className }: { kind: ImageKind; className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.3"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={cn('size-5', className)}
      aria-hidden="true"
    >
      {GLYPHS[kind]}
    </svg>
  )
}

const GLYPHS: Record<ImageKind, React.ReactNode> = {
  scene: (
    <>
      <rect x="2.5" y="5" width="19" height="14" rx="1.2" />
      <path d="M2.5 15.5l5.2-4.6 3.6 3.2 3.1-2.6 7.1 5.4" />
      <circle cx="16.5" cy="8.8" r="1.4" />
    </>
  ),
  portrait: (
    <>
      <ellipse cx="12" cy="9" rx="3.6" ry="4.2" />
      <path d="M4.8 21c.6-4 3.6-6.2 7.2-6.2s6.6 2.2 7.2 6.2" />
    </>
  ),
  sheet: (
    <>
      <circle cx="5.5" cy="5.6" r="1.7" />
      <path d="M5.5 7.6v7.2M3.6 10.2h3.8M4.2 20l1.3-5.2 1.3 5.2" />
      <circle cx="12" cy="5.6" r="1.7" />
      <path d="M12 7.6v7.2M11.2 10.2h1.6M11.4 20l.6-5.2.6 5.2" />
      <circle cx="18.5" cy="5.6" r="1.7" />
      <path d="M18.5 7.6v7.2M16.6 10.2h3.8M17.2 20l1.3-5.2 1.3 5.2" />
    </>
  ),
  location: (
    <>
      <path d="M3 21h18" />
      <path d="M5.5 21V10.5a6.5 6.5 0 0113 0V21" />
      <path d="M9.2 21v-7.2a2.8 2.8 0 015.6 0V21" />
      <path d="M12 2.5v1.5" />
    </>
  ),
  object: (
    <>
      <circle cx="7.2" cy="8.2" r="3.6" />
      <circle cx="7.2" cy="8.2" r="1.3" />
      <path d="M9.8 10.8L20 21M16.2 17.2l1.9-1.9M18.4 19.4l1.6-1.6" />
    </>
  ),
  free: (
    <>
      <path d="M14.8 3.6l5.6 5.6-9.9 9.9-6.4 1.4 1.4-6.4z" />
      <path d="M5.5 18.5l3.3-3.3" />
      <circle cx="10.4" cy="13.6" r="1.2" />
    </>
  ),
}
