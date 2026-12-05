import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { describe, expect, it, vi } from 'vitest'

import { ProseOutlinePanel } from '@/components/prose/ProseOutlinePanel'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { Fragment } from '@/lib/api'

function frag(over: Partial<Fragment>): Fragment {
  return {
    id: 'pr-one',
    type: 'prose',
    name: '',
    description: '',
    content: '',
    tags: [],
    refs: [],
    sticky: false,
    placement: 'user',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    order: 0,
    meta: {},
    archived: false,
    ...over,
  }
}

function render(fragments: Fragment[], mediaById?: Map<string, Fragment>) {
  return renderToStaticMarkup(
    createElement(
      QueryClientProvider,
      { client: new QueryClient() },
      createElement(
        TooltipProvider,
        null,
        createElement(ProseOutlinePanel, {
          storyId: 'story-one',
          fragments,
          activeIndex: 0,
          open: true,
          onJump: vi.fn(),
          mediaById,
        }),
      ),
    ),
  )
}

describe('ProseOutlinePanel passage previews', () => {
  it('renders markdown instead of raw syntax, inline-only inside the button', () => {
    const html = render([
      frag({ id: 'pr-one', content: '## The Void\n\nAwareness returned **without** warning.' }),
      frag({ id: 'pr-two', content: 'Next.' }),
    ])
    expect(html).not.toContain('## The Void')
    expect(html).not.toContain('**without**')
    expect(html).toContain('The Void')
    expect(html).toContain('<strong')
    // Buttons may only hold phrasing content.
    const buttons = html.match(/<button[^>]*data-component-id="prose-outline-item[\s\S]*?<\/button>/g) ?? []
    expect(buttons).toHaveLength(2)
    for (const b of buttons) expect(b).not.toMatch(/<(h[1-6]|p|ul|ol|li|blockquote)[\s>]/)
  })

  it('shows a thumbnail of the linked cover image', () => {
    const image = frag({ id: 'im-cover', type: 'image', name: 'Bastet', content: 'https://media.test/bastet.png' })
    const html = render(
      [
        frag({ id: 'pr-one', content: 'Text.', meta: { visualRefs: [{ fragmentId: 'im-cover', kind: 'image' }] } }),
        frag({ id: 'pr-two', content: 'Next.' }),
      ],
      new Map([[image.id, image]]),
    )
    expect(html).toContain('https://media.test/bastet.png')
  })
})
