import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { PassageQuote } from '@/components/illustration/parts'

describe('PassageQuote', () => {
  it('renders the passage as markdown, not raw asterisks', () => {
    const html = renderToStaticMarkup(createElement(PassageQuote, { text: 'She **froze**. The *letter* was gone.\n\nSecond paragraph.' }))
    expect(html).toContain('<blockquote')
    expect(html).toMatch(/<strong[^>]*>froze<\/strong>/)
    expect(html).toMatch(/<em[^>]*>letter<\/em>/)
    expect(html).not.toContain('**')
    expect((html.match(/<p[\s>]/g) ?? []).length).toBe(2)
  })
})
