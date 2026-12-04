import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  heuristicImageSupport,
  resolveImageSupport,
  clearModelMetadataCache,
} from '../../src/server/llm/model-capabilities'
import { readImageSupport } from '../../src/server/config/provider-models'
import type { ProviderConfig } from '../../src/server/config/schema'

function provider(overrides: Partial<ProviderConfig> = {}): ProviderConfig {
  return {
    id: 'prov-1',
    name: 'Test',
    preset: 'custom',
    baseURL: 'https://example.test/v1',
    apiKey: 'sk-test',
    defaultModel: 'm',
    enabled: true,
    customHeaders: {},
    modelCapabilities: {},
    createdAt: new Date().toISOString(),
    ...overrides,
  }
}

describe('heuristicImageSupport', () => {
  it.each([
    'gpt-4o', 'openai/gpt-4.1-mini', 'claude-sonnet-4-5-20250929', 'anthropic/claude-3.5-sonnet',
    'gemini-3.8-flash', 'qwen/qwen2.5-vl-72b-instruct', 'glm-4.5v', 'meta-llama/llama-4-maverick',
  ])('recognises %s', (id) => {
    expect(heuristicImageSupport(id)).toBe(true)
  })

  it.each(['deepseek-v4-flash', 'deepseek/deepseek-chat-v3-0324', 'glm-5', 'o3-mini', 'llama-3.1-8b'])(
    'does not guess for %s',
    (id) => {
      expect(heuristicImageSupport(id)).toBe(false)
    },
  )
})

describe('readImageSupport', () => {
  it('reads OpenRouter input_modalities', () => {
    expect(readImageSupport({ id: 'a', architecture: { input_modalities: ['text', 'image'] } })).toBe(true)
    expect(readImageSupport({ id: 'a', architecture: { input_modalities: ['text'] } })).toBe(false)
  })
  it('reads the legacy modality string', () => {
    expect(readImageSupport({ id: 'a', architecture: { modality: 'text+image->text' } })).toBe(true)
    expect(readImageSupport({ id: 'a', architecture: { modality: 'text->text' } })).toBe(false)
  })
  it('reads Kimi supports_image_in and modalities.input', () => {
    expect(readImageSupport({ id: 'kimi-for-coding', supports_image_in: true })).toBe(true)
    expect(readImageSupport({ id: 'a', supports_image_in: false, modalities: { input: ['text', 'image'] } })).toBe(false)
    expect(readImageSupport({ id: 'a', modalities: { input: ['text', 'image', 'video'] } })).toBe(true)
  })
  it('is undefined without metadata', () => {
    expect(readImageSupport({ id: 'a' })).toBeUndefined()
  })
})

describe('resolveImageSupport', () => {
  const fetchMock = vi.fn()
  beforeEach(() => {
    clearModelMetadataCache()
    fetchMock.mockReset()
    vi.stubGlobal('fetch', fetchMock)
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('prefers the user override', async () => {
    const p = provider({ modelCapabilities: { 'gpt-4o': { images: false }, 'mystery': { images: true } } })
    expect(await resolveImageSupport(p, 'gpt-4o')).toEqual({ images: false, source: 'override' })
    expect(await resolveImageSupport(p, 'mystery')).toEqual({ images: true, source: 'override' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('uses provider metadata over the heuristic', async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({
      data: [
        { id: 'weird/vision-less', architecture: { input_modalities: ['text'] } },
        { id: 'odd/seer', architecture: { input_modalities: ['text', 'image'] } },
      ],
    })))
    const p = provider()
    expect(await resolveImageSupport(p, 'weird/vision-less')).toEqual({ images: false, source: 'provider' })
    expect(await resolveImageSupport(p, 'odd/seer')).toEqual({ images: true, source: 'provider' })
    // cached
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('falls back to the heuristic when metadata is unavailable', async () => {
    fetchMock.mockRejectedValue(new Error('offline'))
    expect(await resolveImageSupport(provider(), 'gpt-4o')).toEqual({ images: true, source: 'heuristic' })
    expect(await resolveImageSupport(provider(), 'deepseek-v4-flash')).toEqual({ images: false, source: 'none' })
  })

  it('treats native Gemini as image-capable', async () => {
    const p = provider({ preset: 'gemini', baseURL: 'https://generativelanguage.googleapis.com/v1beta' })
    expect(await resolveImageSupport(p, 'gemini-3.8-flash')).toEqual({ images: true, source: 'provider' })
  })
})
