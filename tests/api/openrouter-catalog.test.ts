import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createApp } from '@/server/api'
import { createTempDir } from '../setup'
import { clearOpenRouterCatalogCache, normalizeCatalog, OPENROUTER_MODELS_URL } from '@/server/config/openrouter-catalog'

const RAW = [
  {
    id: 'old/model', name: 'Old: Model', created: 100, context_length: 8192,
    architecture: { input_modalities: ['text'], output_modalities: ['text'] },
    pricing: { prompt: '0.000001', completion: '0.000002' }, supported_parameters: ['temperature'],
  },
  {
    id: 'new/vision:free', name: 'New: Vision (free)', created: 200, context_length: 1048576,
    architecture: { input_modalities: ['text', 'image'], output_modalities: ['text'] },
    pricing: { prompt: '0', completion: '0' }, supported_parameters: ['tools'],
  },
  {
    id: 'img/gen', name: 'Image Gen', created: 300,
    architecture: { input_modalities: ['text'], output_modalities: ['image'] },
  },
]

describe('normalizeCatalog', () => {
  it('keeps text models, newest first, with prices per million tokens', () => {
    const models = normalizeCatalog(RAW)
    expect(models.map(m => m.id)).toEqual(['new/vision:free', 'old/model'])
    expect(models[0]).toMatchObject({ isFree: true, supportsImages: true, supportsTools: true, contextLength: 1048576 })
    expect(models[1]).toMatchObject({ isFree: false, supportsImages: false, promptPrice: 1, completionPrice: 2 })
  })
})

describe('GET /config/openrouter/models', () => {
  let cleanup: () => Promise<void>
  let app: ReturnType<typeof createApp>

  beforeEach(async () => {
    clearOpenRouterCatalogCache()
    const tmp = await createTempDir()
    cleanup = tmp.cleanup
    app = createApp(tmp.path)
  })
  afterEach(async () => {
    vi.unstubAllGlobals()
    await cleanup()
  })

  it('fetches the public catalogue once and caches it', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ data: RAW })))
    vi.stubGlobal('fetch', fetchMock)
    const get = () => app.fetch(new Request('http://localhost/api/config/openrouter/models'))

    const first = await (await get()).json()
    await get()
    expect(first.models.map((m: { id: string }) => m.id)).toEqual(['new/vision:free', 'old/model'])
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0][0]).toBe(OPENROUTER_MODELS_URL)
  })

  it('reports an upstream failure', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('nope', { status: 503 })))
    const res = await app.fetch(new Request('http://localhost/api/config/openrouter/models'))
    expect(res.status).toBe(502)
    expect((await res.json()).error).toMatch(/503/)
  })
})
