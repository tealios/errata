import { memo, type ReactNode } from 'react'
import Markdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'

/** Enough source to fill the clamped lines; the clamp does the visible cut. */
const SOURCE_LIMIT = 400

const inline = (className?: string) =>
  ({ children }: { children?: ReactNode }) => <span className={className}>{children} </span>

const heading = inline('font-display not-italic text-foreground/85')

// Everything collapses to inline spans: the preview lives inside a <button>,
// which only allows phrasing content, and a three-line teaser has no room for
// block layout anyway.
const components: Components = {
  p: inline(),
  h1: heading,
  h2: heading,
  h3: heading,
  h4: heading,
  h5: heading,
  h6: heading,
  ul: inline(),
  ol: inline(),
  li: inline(),
  blockquote: inline('italic'),
  pre: inline(),
  table: () => null,
  hr: () => <span aria-hidden> · </span>,
  br: () => <> </>,
  strong: ({ children }) => <strong className="font-semibold">{children}</strong>,
  em: ({ children }) => <em className="italic">{children}</em>,
  code: ({ children }) => <code className="font-mono text-[0.9em]">{children}</code>,
  a: ({ children }) => <span className="underline decoration-border">{children}</span>,
  img: () => null,
}

export const OutlinePreview = memo(function OutlinePreview({ content }: { content: string }) {
  const source = content.length > SOURCE_LIMIT ? content.slice(0, SOURCE_LIMIT) : content
  return (
    <Markdown remarkPlugins={[remarkGfm]} components={components}>
      {source}
    </Markdown>
  )
})
