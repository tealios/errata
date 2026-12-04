import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import type { ModelMessage } from 'ai'
import { createTempDir } from '../setup'
import { saveAttachment } from '../../src/server/attachments/storage'
import {
  toModelMessagesWithImages,
  appendImagesToLastUserMessage,
} from '../../src/server/attachments/messages'

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII='

describe('attachment message assembly', () => {
  let dataDir: string
  let cleanup: () => Promise<void>
  let attId: string

  beforeEach(async () => {
    const tmp = await createTempDir()
    dataDir = tmp.path
    cleanup = tmp.cleanup
    attId = (await saveAttachment(dataDir, 's1', PNG)).id
  })
  afterEach(async () => { await cleanup() })

  it('inlines image parts on user turns for vision models', async () => {
    const out = await toModelMessagesWithImages([
      { role: 'user', content: 'look', images: [attId] },
      { role: 'assistant', content: 'nice' },
    ], { dataDir, storyId: 's1', supportsImages: true })
    expect(out[0].content).toEqual([
      { type: 'text', text: 'look' },
      expect.objectContaining({ type: 'image', mediaType: 'image/png' }),
    ])
    expect(out[1]).toEqual({ role: 'assistant', content: 'nice' })
  })

  it('swaps images for a note when the model is text-only', async () => {
    const out = await toModelMessagesWithImages(
      [{ role: 'user', content: 'look', images: [attId, attId] }],
      { dataDir, storyId: 's1', supportsImages: false },
    )
    expect(out[0].content).toMatch(/^look\n\n\[2 images attached.*cannot view images/)
  })

  it('leaves text-only turns as plain strings', async () => {
    const out = await toModelMessagesWithImages(
      [{ role: 'user', content: 'hi' }],
      { dataDir, storyId: 's1', supportsImages: true },
    )
    expect(out[0]).toEqual({ role: 'user', content: 'hi' })
  })

  it('appends images to the last user message, keeping existing parts', async () => {
    const messages: ModelMessage[] = [
      { role: 'system', content: 'sys' },
      { role: 'user', content: [{ type: 'text', text: 'prefix', providerOptions: { anthropic: { cacheControl: { type: 'ephemeral' } } } }, { type: 'text', text: 'tail' }] },
    ]
    const out = await appendImagesToLastUserMessage(messages, [attId], { dataDir, storyId: 's1', supportsImages: true })
    const content = out[1].content as Array<{ type: string; text?: string }>
    expect(content.map(p => p.type)).toEqual(['text', 'text', 'text', 'image'])
    expect(content[0]).toHaveProperty('providerOptions')
    // original untouched
    expect((messages[1].content as unknown[]).length).toBe(2)
  })

  it('uses a custom note for a text-only model when given one', async () => {
    const messages: ModelMessage[] = [{ role: 'user', content: 'plan this' }]
    const out = await appendImagesToLastUserMessage(messages, [attId], {
      dataDir, storyId: 's1', supportsImages: false, unseenNote: '[the writer will see it]',
    })
    expect(out[0].content).toEqual([
      { type: 'text', text: 'plan this' },
      { type: 'text', text: '[the writer will see it]' },
    ])
  })

  it('is a no-op without images', async () => {
    const messages: ModelMessage[] = [{ role: 'user', content: 'x' }]
    expect(await appendImagesToLastUserMessage(messages, [], { dataDir, storyId: 's1', supportsImages: true })).toBe(messages)
  })
})
