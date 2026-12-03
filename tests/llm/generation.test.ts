import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createTempDir, seedTestProvider, makeTestSettings } from '../setup'
import {
  createStory,
  createFragment,
  getFragment,
  listFragments,
  updateStory,
} from '@/server/fragments/storage'
import { saveAgentBlockConfig } from '@/server/agents/agent-block-storage'
import { clearPending, getPendingCount } from '@/server/librarian/scheduler'
import type { StoryMeta, Fragment } from '@/server/fragments/schema'

const { mockAgentCtor, mockAgentStream } = vi.hoisted(() => ({
  mockAgentCtor: vi.fn(),
  mockAgentStream: vi.fn(),
}))

// Mock the AI SDK ToolLoopAgent
vi.mock('ai', async () => {
  const actual = await vi.importActual('ai')
  return {
    ...actual,
    ToolLoopAgent: class {
      constructor(config: unknown) {
        mockAgentCtor(config)
      }

      stream(args: unknown) {
        return mockAgentStream(args)
      }
    },
  }
})

import { createApp } from '@/server/api'

function makeStory(settingsOverrides?: Partial<StoryMeta['settings']>): StoryMeta {
  const now = new Date().toISOString()
  return {
    id: 'story-test',
    name: 'Test Story',
    description: 'A test story',
    coverImage: null,
    summary: '',
    createdAt: now,
    updatedAt: now,
    settings: makeTestSettings(settingsOverrides),
  }
}

function makeFragment(overrides: Partial<Fragment>): Fragment {
  const now = new Date().toISOString()
  return {
    id: 'pr-0001',
    type: 'prose',
    name: 'Test',
    description: 'A test fragment',
    content: 'Test content',
    tags: [],
    refs: [],
    sticky: false,
    placement: 'user' as const,
    createdAt: now,
    updatedAt: now,
    order: 0,
    meta: {},
    ...overrides,
  }
}

/** Extract text from a message content that may be a string or an array of TextParts */
function extractText(content: string | Array<{ type: string; text: string }>): string {
  if (typeof content === 'string') return content
  return content.map(p => p.text).join('')
}

function extractMessageText(messages: Array<{ role: string; content: string | Array<{ type: string; text: string }> }>, role: string): string {
  return messages
    .filter(message => message.role === role)
    .map(message => extractText(message.content))
    .join('\n\n')
}

function createMockStreamResult(text: string) {
  // Create a minimal mock that mimics the streamText result
  const encoder = new TextEncoder()
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(encoder.encode(text))
      controller.close()
    },
  })

  // Create a proper ReadableStream for textStream that supports tee()
  const textStream = new ReadableStream<string>({
    start(controller) {
      controller.enqueue(text)
      controller.close()
    },
  })

  // fullStream: async iterable of AI SDK v6 TextStreamPart events
  async function* generateFullStream() {
    yield { type: 'text-delta' as const, text }
    yield { type: 'finish' as const, finishReason: 'stop' }
  }
  const fullStream = generateFullStream()

  return {
    textStream,
    fullStream,
    text: Promise.resolve(text),
    usage: Promise.resolve({ promptTokens: 10, completionTokens: 20, totalTokens: 30 }),
    totalUsage: Promise.resolve({ inputTokens: 10, outputTokens: 20 }),
    finishReason: Promise.resolve('stop' as const),
    steps: Promise.resolve([]),
    toTextStreamResponse: () => new Response(stream, {
      headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    }),
    toUIMessageStreamResponse: () => new Response(stream, {
      headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    }),
  }
}

/** A stream result whose fullStream emits some text then throws (provider error). */
function createThrowingStreamResult(partialText: string) {
  async function* generateFullStream() {
    if (partialText) yield { type: 'text-delta' as const, text: partialText }
    throw new Error('provider exploded mid-stream')
  }
  return {
    fullStream: generateFullStream(),
    totalUsage: Promise.resolve({ inputTokens: 10, outputTokens: 5 }),
    finishReason: Promise.resolve('error' as const),
  }
}

describe('generation endpoint', () => {
  let dataDir: string
  let cleanup: () => Promise<void>
  let app: ReturnType<typeof createApp>
  const storyId = 'story-test'

  async function api(path: string, init?: RequestInit) {
    const res = await app.fetch(
      new Request(`http://localhost/api${path}`, init),
    )
    return res
  }

  beforeEach(async () => {
    clearPending()
    const tmp = await createTempDir()
    dataDir = tmp.path
    cleanup = tmp.cleanup
    await seedTestProvider(dataDir)
    app = createApp(dataDir)
    await createStory(dataDir, makeStory())
    vi.clearAllMocks()
  })

  afterEach(async () => {
    clearPending()
    await cleanup()
  })

  it('POST /stories/:storyId/generate calls writer agent with correct context', async () => {
    const guideline = makeFragment({
      id: 'gl-0001',
      type: 'guideline',
      name: 'Tone',
      description: 'Writing tone',
      content: 'Dark gothic style.',
      sticky: true,
    })
    await createFragment(dataDir, storyId, guideline)

    mockAgentStream.mockResolvedValue(
      createMockStreamResult('The shadows deepened.') as any,
    )

    const res = await api(`/stories/${storyId}/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        input: 'Continue the story',
        saveResult: false,
      }),
    })

    expect(res.status).toBe(200)
    expect(mockAgentStream).toHaveBeenCalledTimes(1)

    const callArgs = mockAgentStream.mock.calls[0][0] as any
    expect(callArgs.messages).toBeDefined()
    const msg = callArgs.messages!.find((m: any) => m.role === 'user')
    const userText = extractText(msg!.content)
    expect(userText).toContain('Dark gothic style.')
    expect(userText).toContain('Continue the story')
  })

  it('does NOT save a fragment when the stream fails (non-abort error)', async () => {
    mockAgentStream.mockResolvedValue(createThrowingStreamResult('partial prose that never finished') as any)

    const before = await listFragments(dataDir, storyId, 'prose')

    const res = await api(`/stories/${storyId}/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ input: 'Continue', saveResult: true }),
    })

    // Drain the (errored) body so the server-side stream runs to completion.
    await res.text().catch(() => {})
    await new Promise((r) => setTimeout(r, 50))

    const after = await listFragments(dataDir, storyId, 'prose')
    expect(after.length).toBe(before.length) // no phantom fragment persisted
    expect(getPendingCount()).toBe(0) // librarian not triggered for a failed run
  })

  it('POST /stories/:storyId/generate applies writer instruction replacement from agent config', async () => {
    await saveAgentBlockConfig(dataDir, storyId, 'generation.writer', {
      customBlocks: [],
      overrides: {
        instructions: {
          contentMode: 'override',
          customContent: 'You are a haiku-only writing engine.',
        },
      },
      blockOrder: [],
      disabledTools: [],
    })

    mockAgentStream.mockResolvedValue(
      createMockStreamResult('Generated text.') as any,
    )

    const res = await api(`/stories/${storyId}/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        input: 'Write something',
        saveResult: false,
      }),
    })

    expect(res.status).toBe(200)

    const callArgs = mockAgentStream.mock.calls[0][0] as any
    const systemText = extractMessageText(callArgs.messages, 'system')
    expect(systemText).toContain('You are a haiku-only writing engine.')
    expect(systemText).not.toContain('You are a creative writing assistant. Your task is to write prose that continues the story based on the author\'s direction.')
  })

  it('POST /stories/:storyId/generate applies writer instruction prepend and append from agent config', async () => {
    await saveAgentBlockConfig(dataDir, storyId, 'generation.writer', {
      customBlocks: [],
      overrides: {
        instructions: {
          contentMode: 'prepend',
          customContent: 'BEGIN WITH SPARE, CLIPPED SENTENCES.',
        },
        tools: {
          contentMode: 'append',
          customContent: 'Do not call tools unless continuity depends on it.',
        },
      },
      blockOrder: [],
      disabledTools: [],
    })

    mockAgentStream.mockResolvedValue(
      createMockStreamResult('Generated text.') as any,
    )

    const res = await api(`/stories/${storyId}/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        input: 'Write something',
        saveResult: false,
      }),
    })

    expect(res.status).toBe(200)

    const callArgs = mockAgentStream.mock.calls[0][0] as any
    const systemText = extractMessageText(callArgs.messages, 'system')
    expect(systemText).toContain('BEGIN WITH SPARE, CLIPPED SENTENCES.')
    expect(systemText).toContain('Do not call tools unless continuity depends on it.')
  })

  it('POST /stories/:storyId/generate passes resolved temperature to the writer agent', async () => {
    const story = makeStory({
      modelOverrides: {
        'generation.writer': { temperature: 0.42 },
      },
    })
    await updateStory(dataDir, story)

    mockAgentStream.mockResolvedValue(
      createMockStreamResult('Generated text.') as any,
    )

    const res = await api(`/stories/${storyId}/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        input: 'Write something',
        saveResult: false,
      }),
    })

    expect(res.status).toBe(200)

    const callArgs = mockAgentCtor.mock.calls[0][0] as any
    expect(callArgs.temperature).toBe(0.42)
  })

  it('POST /stories/:storyId/generate includes fragment tools', async () => {
    mockAgentStream.mockResolvedValue(
      createMockStreamResult('Generated text.') as any,
    )

    const res = await api(`/stories/${storyId}/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        input: 'Write something',
        saveResult: false,
      }),
    })

    expect(res.status).toBe(200)

    const callArgs = mockAgentCtor.mock.calls[0][0] as any
    expect(callArgs.tools).toBeDefined()
    expect(callArgs.tools).not.toHaveProperty('getCharacter')
    expect(callArgs.tools).not.toHaveProperty('listCharacters')
    expect(callArgs.tools).toHaveProperty('listFragmentTypes')
  })

  it('POST /stories/:storyId/generate includes all tools by default (no disabledTools)', async () => {
    mockAgentStream.mockResolvedValue(
      createMockStreamResult('Generated text.') as any,
    )

    const res = await api(`/stories/${storyId}/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        input: 'Write something',
        saveResult: false,
      }),
    })

    expect(res.status).toBe(200)

    const callArgs = mockAgentCtor.mock.calls[0][0] as any
    expect(callArgs.tools).toHaveProperty('listFragmentTypes')
    expect(callArgs.tools).toHaveProperty('getFragment')
    expect(callArgs.tools).toHaveProperty('listFragments')
    expect(callArgs.tools).toHaveProperty('searchFragments')
  })

  it('POST /stories/:storyId/generate excludes tools listed in disabledTools', async () => {
    await saveAgentBlockConfig(dataDir, storyId, 'generation.writer', {
      customBlocks: [],
      overrides: {},
      blockOrder: [],
      disabledTools: ['listFragments', 'getFragment', 'searchFragments'],
    })

    mockAgentStream.mockResolvedValue(
      createMockStreamResult('Generated text.') as any,
    )

    const res = await api(`/stories/${storyId}/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        input: 'Write something',
        saveResult: false,
      }),
    })

    expect(res.status).toBe(200)

    const callArgs = mockAgentCtor.mock.calls[0][0] as any
    expect(callArgs.tools).toHaveProperty('listFragmentTypes')
    expect(callArgs.tools).not.toHaveProperty('listFragments')
    expect(callArgs.tools).not.toHaveProperty('getFragment')
    expect(callArgs.tools).not.toHaveProperty('searchFragments')
  })

  it('POST /stories/:storyId/generate saves result when saveResult=true', async () => {
    mockAgentStream.mockResolvedValue(
      createMockStreamResult('The dragon roared.') as any,
    )

    const res = await api(`/stories/${storyId}/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        input: 'Add a dragon scene',
        saveResult: true,
      }),
    })

    expect(res.status).toBe(200)

    // Wait for the text to be consumed from stream
    await res.text()

    // Give a moment for async save
    await new Promise((r) => setTimeout(r, 100))

    // Verify the generated prose was saved
    const fragments = await listFragments(dataDir, storyId, 'prose')
    expect(fragments.length).toBe(1)
    expect(fragments[0].content).toBe('The dragon roared.')
    expect(fragments[0].type).toBe('prose')
  })

  it('attaches pasted images to the writer prompt and records them on the fragment', async () => {
    const { updateProvider } = await import('@/server/config/storage')
    await updateProvider(dataDir, 'test-provider', { modelCapabilities: { 'test-model': { images: true } } })
    const { saveAttachment } = await import('@/server/attachments/storage')
    const att = await saveAttachment(dataDir, storyId, 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=')
    mockAgentStream.mockResolvedValue(createMockStreamResult('The lighthouse leaned.') as any)

    const res = await api(`/stories/${storyId}/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ input: 'Describe this place', images: [att.id, '../nope'], saveResult: true }),
    })
    await res.text()
    await new Promise((r) => setTimeout(r, 100))

    const messages = mockAgentStream.mock.calls[0][0].messages as Array<{ role: string; content: unknown }>
    const lastUser = [...messages].reverse().find(m => m.role === 'user')!
    const parts = lastUser.content as Array<{ type: string }>
    expect(parts.filter(p => p.type === 'image')).toHaveLength(1)
    expect(parts[parts.length - 1]).toMatchObject({ type: 'image', mediaType: 'image/png' })

    const [fragment] = await listFragments(dataDir, storyId, 'prose')
    expect(fragment.meta.generatedImages).toEqual([att.id])
  })

  it('tells a text-only writer that images were attached instead of sending them', async () => {
    const { saveAttachment } = await import('@/server/attachments/storage')
    const att = await saveAttachment(dataDir, storyId, 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=')
    mockAgentStream.mockResolvedValue(createMockStreamResult('Prose.') as any)

    const res = await api(`/stories/${storyId}/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ input: 'Describe this place', images: [att.id] }),
    })
    await res.text()

    const messages = mockAgentStream.mock.calls[0][0].messages as Array<{ role: string; content: unknown }>
    const lastUser = [...messages].reverse().find(m => m.role === 'user')!
    const parts = lastUser.content as Array<{ type: string; text?: string }>
    expect(parts.some(p => p.type === 'image')).toBe(false)
    expect(parts[parts.length - 1].text).toMatch(/cannot view images/)
  })

  it('POST /stories/:storyId/generate schedules librarian analysis by default after save', async () => {
    mockAgentStream.mockResolvedValue(
      createMockStreamResult('The dragon roared.') as any,
    )

    const res = await api(`/stories/${storyId}/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        input: 'Add a dragon scene',
        saveResult: true,
      }),
    })

    expect(res.status).toBe(200)
    await res.text()
    await new Promise((r) => setTimeout(r, 100))

    expect(getPendingCount()).toBe(1)
  })

  it('POST /stories/:storyId/generate skips librarian analysis when auto analysis is disabled', async () => {
    clearPending()
    const story = makeStory({ disableLibrarianAutoAnalysis: true })
    await updateStory(dataDir, story)

    mockAgentStream.mockResolvedValue(
      createMockStreamResult('The dragon roared.') as any,
    )

    const res = await api(`/stories/${storyId}/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        input: 'Add a dragon scene',
        saveResult: true,
      }),
    })

    expect(res.status).toBe(200)
    await res.text()
    await new Promise((r) => setTimeout(r, 100))

    expect(getPendingCount()).toBe(0)
  })

  it('returns 404 for non-existent story', async () => {
    const res = await api('/stories/nonexistent/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        input: 'Hello',
        saveResult: false,
      }),
    })

    expect(res.status).toBe(404)
  })

  it('returns 400 when input is empty', async () => {
    const res = await api(`/stories/${storyId}/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        input: '',
        saveResult: false,
      }),
    })

    expect(res.status).toBe(422)
  })

  // --- Regenerate mode ---

  it('regenerate mode replaces fragment content and stores previousContent', async () => {
    const original = makeFragment({
      id: 'pr-regen',
      content: 'Original prose content.',
    })
    await createFragment(dataDir, storyId, original)

    mockAgentStream.mockResolvedValue(
      createMockStreamResult('Regenerated prose content.') as any,
    )

    const res = await api(`/stories/${storyId}/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        input: 'Take a different direction',
        saveResult: true,
        mode: 'regenerate',
        fragmentId: 'pr-regen',
      }),
    })

    expect(res.status).toBe(200)
    await res.text()
    await new Promise((r) => setTimeout(r, 100))

    // Original fragment should be unchanged
    const originalFragment = await getFragment(dataDir, storyId, 'pr-regen')
    expect(originalFragment!.content).toBe('Original prose content.')

    // A new variation fragment should be created
    const allFragments = await listFragments(dataDir, storyId, 'prose')
    const variation = allFragments.find((f) => f.meta?.variationOf === 'pr-regen')
    expect(variation).toBeDefined()
    expect(variation!.content).toBe('Regenerated prose content.')
    expect(variation!.meta.generationMode).toBe('regenerate')

    // Should have 2 fragments now (original + variation)
    expect(allFragments.length).toBe(2)
  })

  // --- Refine mode ---

  it('refine mode includes existing content in prompt and replaces fragment', async () => {
    const original = makeFragment({
      id: 'pr-refine',
      content: 'The hero walked slowly through the forest.',
    })
    await createFragment(dataDir, storyId, original)

    mockAgentStream.mockResolvedValue(
      createMockStreamResult('The hero crept through the dark forest.') as any,
    )

    const res = await api(`/stories/${storyId}/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        input: 'Make it more suspenseful',
        saveResult: true,
        mode: 'refine',
        fragmentId: 'pr-refine',
      }),
    })

    expect(res.status).toBe(200)
    await res.text()
    await new Promise((r) => setTimeout(r, 100))

    // Verify the prompt included existing content
    const callArgs = mockAgentStream.mock.calls[0][0] as any
    const userMsg = callArgs.messages!.find((m: any) => m.role === 'user')
    const userText = extractText(userMsg!.content)
    expect(userText).toContain('The hero walked slowly through the forest.')
    expect(userText).toContain('Make it more suspenseful')

    // Verify a NEW fragment was created (not updated in-place)
    const originalFragment = await getFragment(dataDir, storyId, 'pr-refine')
    expect(originalFragment!.content).toBe('The hero walked slowly through the forest.') // Original unchanged

    // Find the new variation fragment
    const allFragments = await listFragments(dataDir, storyId, 'prose')
    const variation = allFragments.find(f => f.meta?.variationOf === 'pr-refine')
    expect(variation).toBeDefined()
    expect(variation!.content).toBe('The hero crept through the dark forest.')
    expect(variation!.meta.generationMode).toBe('refine')
  })

  // --- Validation ---

  it('returns 422 when mode=regenerate but fragmentId is missing', async () => {
    const res = await api(`/stories/${storyId}/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        input: 'Regenerate this',
        saveResult: true,
        mode: 'regenerate',
      }),
    })

    expect(res.status).toBe(422)
    const body = await res.json()
    expect(body.error).toContain('fragmentId')
  })

  it('returns 404 when mode=regenerate with nonexistent fragment', async () => {
    mockAgentStream.mockResolvedValue(
      createMockStreamResult('test') as any,
    )

    const res = await api(`/stories/${storyId}/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        input: 'Regenerate this',
        saveResult: true,
        mode: 'regenerate',
        fragmentId: 'pr-nonexistent',
      }),
    })

    expect(res.status).toBe(404)
    const body = await res.json()
    expect(body.error).toContain('Fragment not found')
  })

  // --- Revert endpoint ---

  it('POST /stories/:storyId/fragments/:fragmentId/revert restores previousContent', async () => {
    const fragment = makeFragment({
      id: 'pr-revert',
      content: 'New content after regenerate.',
      meta: { previousContent: 'Original content before regenerate.' },
    })
    await createFragment(dataDir, storyId, fragment)

    const res = await api(`/stories/${storyId}/fragments/pr-revert/revert`, {
      method: 'POST',
    })

    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.content).toBe('Original content before regenerate.')

    // Verify on disk
    const reverted = await getFragment(dataDir, storyId, 'pr-revert')
    expect(reverted!.content).toBe('Original content before regenerate.')
    expect(reverted!.meta.previousContent).toBeUndefined()
  })

  it('POST /stories/:storyId/fragments/:fragmentId/revert returns 422 when no previousContent', async () => {
    const fragment = makeFragment({
      id: 'pr-norevert',
      content: 'Some content.',
      meta: {},
    })
    await createFragment(dataDir, storyId, fragment)

    const res = await api(`/stories/${storyId}/fragments/pr-norevert/revert`, {
      method: 'POST',
    })

    expect(res.status).toBe(422)
    const body = await res.json()
    expect(body.error).toContain('No previous')
  })

  it('POST /stories/:storyId/fragments/:fragmentId/revert returns 404 for nonexistent fragment', async () => {
    const res = await api(`/stories/${storyId}/fragments/pr-ghost/revert`, {
      method: 'POST',
    })

    expect(res.status).toBe(404)
  })
})
