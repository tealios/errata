import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  normalizeImageModels,
  splitCount,
  generateImages,
  listImageModels,
  isOpenRouterProvider,
  clearImageModelCache,
} from '@/server/images/openrouter'
import type { ProviderConfig } from '@/server/config/schema'

const provider: ProviderConfig = {
  id: 'prov-or',
  name: 'OpenRouter',
  preset: 'openrouter',
  baseURL: 'https://openrouter.ai/api/v1/',
  apiKey: 'sk-test',
  defaultModel: 'x/y',
  enabled: true,
  customHeaders: {},
  modelCapabilities: {},
  createdAt: new Date().toISOString(),
}

const catalog = {
  data: [
    {
      id: 'google/one-at-a-time',
      name: 'One',
      created: 2,
      supported_parameters: {
        aspect_ratio: { type: 'enum', values: ['1:1', '16:9', 'auto'] },
        n: { type: 'range', min: 1, max: 1 },
        input_references: { type: 'range', min: 0, max: 4 },
      },
    },
    {
      id: 'openai/batcher',
      name: 'Batcher',
      created: 3,
      supported_parameters: { n: { type: 'range', min: 1, max: 10 } },
    },
    {
      id: 'krea/editor',
      supported_parameters: { input_references: { type: 'range', min: 1, max: 4 } },
    },
  ],
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

describe('openrouter images', () => {
  let fetchMock: ReturnType<typeof vi.fn>

  beforeEach(() => {
    clearImageModelCache()
    fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
  })
  afterEach(() => vi.unstubAllGlobals())

  it('normalizes catalog entries, dropping auto and reading n', () => {
    const [batcher, one] = normalizeImageModels(catalog.data.slice(0, 2))
    expect(batcher).toMatchObject({ id: 'openai/batcher', maxPerRequest: 10, aspectRatios: [] })
    expect(one).toMatchObject({ id: 'google/one-at-a-time', maxPerRequest: 1, aspectRatios: ['1:1', '16:9'], supportsReferences: true })
  })

  it('splits counts into batches the model accepts', () => {
    expect(splitCount(5, 2)).toEqual([2, 2, 1])
    expect(splitCount(3, 10)).toEqual([3])
    expect(splitCount(2, 0)).toEqual([1, 1])
  })

  it('recognizes OpenRouter by preset or host', () => {
    expect(isOpenRouterProvider({ preset: 'custom', baseURL: 'https://openrouter.ai/api/v1' })).toBe(true)
    expect(isOpenRouterProvider({ preset: 'openai', baseURL: 'https://api.openai.com/v1' })).toBe(false)
  })

  it('lists text-to-image models only, and caches', async () => {
    fetchMock.mockResolvedValue(jsonResponse(catalog))
    const models = await listImageModels(provider)
    expect(models.map((m) => m.id)).toEqual(['openai/batcher', 'google/one-at-a-time'])
    await listImageModels(provider)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0][0]).toBe('https://openrouter.ai/api/v1/images/models')
  })

  it('fans out one request per image for single-image models and keeps a listed aspect', async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (url.endsWith('/images/models')) return jsonResponse(catalog)
      return jsonResponse({ data: [{ b64_json: 'QUJD', media_type: 'image/jpeg' }], usage: { cost: 0.03 } })
    })
    const result = await generateImages({ provider, modelId: 'google/one-at-a-time', prompt: 'a lamp', count: 3, aspectRatio: '16:9' })
    expect(result.images).toHaveLength(3)
    expect(result.images[0].dataUrl).toBe('data:image/jpeg;base64,QUJD')
    expect(result.cost).toBeCloseTo(0.09)
    const posts = fetchMock.mock.calls.filter(([u]) => String(u).endsWith('/images'))
    expect(posts).toHaveLength(3)
    const body = JSON.parse(posts[0][1].body)
    expect(body).toMatchObject({ model: 'google/one-at-a-time', prompt: 'a lamp', aspect_ratio: '16:9' })
    expect(body.n).toBeUndefined()
  })

  it('drops an aspect ratio the model does not list and batches n', async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (url.endsWith('/images/models')) return jsonResponse(catalog)
      return jsonResponse({ data: [{ b64_json: 'QQ==' }, { b64_json: 'Qg==' }] })
    })
    const result = await generateImages({ provider, modelId: 'openai/batcher', prompt: 'p', count: 2, aspectRatio: '21:9' })
    expect(result.images.map((i) => i.mediaType)).toEqual(['image/png', 'image/png'])
    const post = fetchMock.mock.calls.find(([u]) => String(u).endsWith('/images'))!
    const body = JSON.parse(post[1].body)
    expect(body.n).toBe(2)
    expect(body.aspect_ratio).toBeUndefined()
  })

  it('returns partial results, and surfaces the provider error when nothing came back', async () => {
    let call = 0
    fetchMock.mockImplementation(async (url: string) => {
      if (url.endsWith('/images/models')) return jsonResponse(catalog)
      call++
      return call === 1
        ? jsonResponse({ data: [{ b64_json: 'QQ==' }] })
        : jsonResponse({ error: { message: 'Content policy' } }, 400)
    })
    const partial = await generateImages({ provider, modelId: 'google/one-at-a-time', prompt: 'p', count: 2 })
    expect(partial.images).toHaveLength(1)

    fetchMock.mockImplementation(async (url: string) =>
      url.endsWith('/images/models') ? jsonResponse(catalog) : jsonResponse({ error: { message: 'Content policy' } }, 400))
    await expect(generateImages({ provider, modelId: 'google/one-at-a-time', prompt: 'p', count: 1 }))
      .rejects.toThrow('Content policy (400)')
  })
})
