import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createTempDir, makeTestSettings, seedTestProvider } from '../setup'
import { createApp } from '@/server/api'
import { createStory } from '@/server/fragments/storage'
import { getGlobalConfig } from '@/server/config/storage'
import { clearModelMetadataCache } from '@/server/llm/model-capabilities'

const PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII='

describe('attachment + capability routes', () => {
  let dataDir: string
  let cleanup: () => Promise<void>
  let app: ReturnType<typeof createApp>
  const storyId = 'story-test'

  async function api(path: string, init?: RequestInit) {
    return app.fetch(new Request(`http://localhost/api${path}`, init))
  }

  beforeEach(async () => {
    const tmp = await createTempDir()
    dataDir = tmp.path
    cleanup = tmp.cleanup
    await seedTestProvider(dataDir)
    const now = new Date().toISOString()
    await createStory(dataDir, {
      id: storyId, name: 'T', description: '', coverImage: null, summary: '',
      createdAt: now, updatedAt: now, settings: makeTestSettings(),
    })
    app = createApp(dataDir)
    clearModelMetadataCache()
    // No network: provider metadata lookups fail, heuristics/overrides decide.
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))
  })

  afterEach(async () => {
    vi.unstubAllGlobals()
    await cleanup()
  })

  it('uploads and serves an image', async () => {
    const up = await api(`/stories/${storyId}/attachments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dataUrl: `data:image/png;base64,${PNG_B64}` }),
    })
    expect(up.status).toBe(200)
    const { id, mediaType } = await up.json() as { id: string; mediaType: string }
    expect(mediaType).toBe('image/png')

    const get = await api(`/stories/${storyId}/attachments/${id}`)
    expect(get.status).toBe(200)
    expect(get.headers.get('content-type')).toBe('image/png')
    expect(Buffer.from(await get.arrayBuffer()).toString('base64')).toBe(PNG_B64)
  })

  it('rejects non-image uploads', async () => {
    const up = await api(`/stories/${storyId}/attachments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dataUrl: 'data:text/html;base64,PGgxPmhpPC9oMT4=' }),
    })
    expect(up.status).toBe(422)
  })

  it('404s for unknown attachments', async () => {
    expect((await api(`/stories/${storyId}/attachments/att-0000000000000000`)).status).toBe(404)
  })

  it('reports capabilities and honours an override', async () => {
    const config = await getGlobalConfig(dataDir)
    const provider = config.providers[0]

    const before = await (await api(`/stories/${storyId}/model-capabilities?role=librarian.chat`)).json() as {
      images: boolean; modelId: string; providerId: string
    }
    expect(before.providerId).toBe(provider.id)

    const set = await api(`/config/providers/${provider.id}/model-capabilities`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ modelId: before.modelId, images: !before.images }),
    })
    expect(set.status).toBe(200)

    const after = await (await api(`/stories/${storyId}/model-capabilities?role=librarian.chat`)).json() as { images: boolean; source: string }
    expect(after).toMatchObject({ images: !before.images, source: 'override' })

    await api(`/config/providers/${provider.id}/model-capabilities`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ modelId: before.modelId, images: null }),
    })
    const cleared = await (await api(`/stories/${storyId}/model-capabilities?role=librarian.chat`)).json() as { source: string }
    expect(cleared.source).not.toBe('override')
  })
})
