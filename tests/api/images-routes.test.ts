import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createTempDir, makeTestSettings } from '../setup'
import { createApp } from '@/server/api'
import { createStory, createFragment, getFragment, listFragments } from '@/server/fragments/storage'
import { getGlobalConfig, saveGlobalConfig } from '@/server/config/storage'
import type { Fragment } from '@/server/fragments/schema'

const { generateImagesMock, writePromptMock, writeImagePromptMock } = vi.hoisted(() => ({
  generateImagesMock: vi.fn(),
  writePromptMock: vi.fn(),
  writeImagePromptMock: vi.fn(),
}))

vi.mock('@/server/images/openrouter', async (orig) => ({
  ...(await orig<typeof import('@/server/images/openrouter')>()),
  generateImages: generateImagesMock,
  getImageModelInfo: vi.fn(async () => ({ id: 'img/model', name: 'Img', aspectRatios: ['16:9'], maxPerRequest: 1, supportsReferences: true, maxReferences: 2 })),
}))

vi.mock('@/server/images/prompt', async (orig) => ({
  ...(await orig<typeof import('@/server/images/prompt')>()),
  writeIllustrationPrompt: writePromptMock,
  writeImagePrompt: writeImagePromptMock,
}))

const PNG = 'data:image/png;base64,iVBORw0KGgo='

function prose(id: string, content: string): Fragment {
  const now = new Date().toISOString()
  return {
    id, type: 'prose', name: id, description: '', content, tags: [], refs: [], sticky: false,
    placement: 'user', createdAt: now, updatedAt: now, order: 0, meta: {}, archived: false, version: 1, versions: [],
  }
}

describe('image routes', () => {
  let dataDir: string
  let cleanup: () => Promise<void>
  let app: ReturnType<typeof createApp>
  const storyId = 'story-img'

  const call = (path: string, init?: RequestInit) =>
    app.fetch(new Request(`http://localhost/api${path}`, {
      ...init,
      headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
    }))

  async function configure(imageGeneration: Record<string, unknown>) {
    const config = await getGlobalConfig(dataDir)
    config.providers.push({
      id: 'prov-or', name: 'OpenRouter', preset: 'openrouter', baseURL: 'https://openrouter.ai/api/v1',
      apiKey: 'sk', defaultModel: 'x', enabled: true, customHeaders: {}, modelCapabilities: {}, createdAt: new Date().toISOString(),
    })
    config.imageGeneration = { ...config.imageGeneration, ...imageGeneration }
    await saveGlobalConfig(dataDir, config)
  }

  beforeEach(async () => {
    const tmp = await createTempDir()
    dataDir = tmp.path
    cleanup = tmp.cleanup
    app = createApp(dataDir)
    generateImagesMock.mockReset()
    writePromptMock.mockReset()
    writeImagePromptMock.mockReset()
    await createStory(dataDir, {
      id: storyId, name: 'Img', description: '', coverImage: null, summary: '',
      createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
      settings: makeTestSettings({ imageStyle: 'Ink wash.' }),
    })
    await createFragment(dataDir, storyId, prose('pr-lamp', 'She lit the lamp.'))
  })
  afterEach(async () => { await cleanup() })

  it('reports unavailable until a provider and model are chosen', async () => {
    let res = await call('/config/image-generation')
    expect(await res.json()).toMatchObject({ available: false, reason: 'no-provider' })

    await configure({ providerId: 'prov-or' })
    res = await call('/config/image-generation')
    const status = await res.json()
    expect(status).toMatchObject({ available: false, reason: 'no-model' })
    expect(status.eligibleProviders).toEqual([{ id: 'prov-or', name: 'OpenRouter' }])

    res = await call('/config/image-generation', { method: 'PUT', body: JSON.stringify({ modelId: 'img/model', defaultCount: 3 }) })
    expect(await res.json()).toMatchObject({ modelId: 'img/model', defaultCount: 3 })
    res = await call('/config/image-generation')
    expect(await res.json()).toMatchObject({ available: true, model: { id: 'img/model' } })
  })

  it('refuses to generate when unconfigured', async () => {
    const res = await call(`/stories/${storyId}/images/generate`, { method: 'POST', body: JSON.stringify({ fragmentId: 'pr-lamp', mode: 'guided' }) })
    expect(res.status).toBe(409)
  })

  it('guided: librarian writes the prompt, then the model draws', async () => {
    await configure({ providerId: 'prov-or', modelId: 'img/model' })
    writePromptMock.mockResolvedValue('A woman lights a brass lamp.')
    generateImagesMock.mockResolvedValue({ images: [{ dataUrl: PNG, mediaType: 'image/png' }, { dataUrl: PNG, mediaType: 'image/png' }] })

    const res = await call(`/stories/${storyId}/images/generate`, {
      method: 'POST',
      body: JSON.stringify({ fragmentId: 'pr-lamp', mode: 'guided', guidance: 'close on her hands', count: 2, aspectRatio: '16:9' }),
    })
    expect(res.status).toBe(200)
    const data = await res.json()
    expect(data.batch.images).toHaveLength(2)
    expect(data.batch).toMatchObject({ subjectId: 'pr-lamp', kind: 'scene', mode: 'guided', prompt: 'A woman lights a brass lamp.' })
    expect(data.prompt).toBe('A woman lights a brass lamp.')
    expect(data.sentPrompt).toBe('A woman lights a brass lamp.\n\nInk wash.')
    expect(generateImagesMock.mock.calls[0][0].prompt).toBe(data.sentPrompt)
    expect(writePromptMock).toHaveBeenCalledWith(dataDir, storyId, 'pr-lamp', 'close on her hands')
    expect(generateImagesMock.mock.calls[0][0]).toMatchObject({ modelId: 'img/model', count: 2, aspectRatio: '16:9' })
  })

  it('regenerating with a known prompt skips the librarian but keeps house style', async () => {
    await configure({ providerId: 'prov-or', modelId: 'img/model' })
    generateImagesMock.mockResolvedValue({ images: [{ dataUrl: PNG, mediaType: 'image/png' }] })
    const res = await call(`/stories/${storyId}/images/generate`, {
      method: 'POST', body: JSON.stringify({ fragmentId: 'pr-lamp', mode: 'guided', prompt: 'A lamp.' }),
    })
    const data = await res.json()
    expect(data.prompt).toBe('A lamp.')
    expect(data.sentPrompt).toBe('A lamp.\n\nInk wash.')
    expect(writePromptMock).not.toHaveBeenCalled()
  })

  it('freeform requires a prompt and gets the house style unless switched off', async () => {
    await configure({ providerId: 'prov-or', modelId: 'img/model' })
    generateImagesMock.mockResolvedValue({ images: [{ dataUrl: PNG, mediaType: 'image/png' }] })
    let res = await call(`/stories/${storyId}/images/generate`, { method: 'POST', body: JSON.stringify({ fragmentId: 'pr-lamp', mode: 'freeform' }) })
    expect(res.status).toBe(422)
    res = await call(`/stories/${storyId}/images/generate`, { method: 'POST', body: JSON.stringify({ fragmentId: 'pr-lamp', mode: 'freeform', prompt: 'Just a moon.' }) })
    expect(await res.json()).toMatchObject({ prompt: 'Just a moon.', sentPrompt: 'Just a moon.\n\nInk wash.', styled: true })
    res = await call(`/stories/${storyId}/images/generate`, {
      method: 'POST', body: JSON.stringify({ fragmentId: 'pr-lamp', mode: 'freeform', prompt: 'Just a moon.', applyStyle: false }),
    })
    expect(await res.json()).toMatchObject({ sentPrompt: 'Just a moon.', styled: false })
    expect(generateImagesMock.mock.calls[1][0].prompt).toBe('Just a moon.')
  })

  it('puts the house style first when placement is start', async () => {
    await configure({ providerId: 'prov-or', modelId: 'img/model' })
    generateImagesMock.mockResolvedValue({ images: [{ dataUrl: PNG, mediaType: 'image/png' }] })
    await call(`/stories/${storyId}/settings`, { method: 'PATCH', body: JSON.stringify({ imageStylePlacement: 'start' }) })
    const res = await call(`/stories/${storyId}/images/generate`, {
      method: 'POST', body: JSON.stringify({ fragmentId: 'pr-lamp', mode: 'freeform', prompt: 'Just a moon.' }),
    })
    expect((await res.json()).sentPrompt).toBe('Ink wash.\n\nJust a moon.')
  })

  it('attach saves an image fragment and appends it to the passage refs', async () => {
    for (const prompt of ['First lamp', 'Second lamp']) {
      const res = await call(`/stories/${storyId}/images/attach`, {
        method: 'POST', body: JSON.stringify({ fragmentId: 'pr-lamp', dataUrl: PNG, prompt, mode: 'guided', aspectRatio: '16:9' }),
      })
      expect(res.status).toBe(200)
    }
    const images = await listFragments(dataDir, storyId, 'image')
    expect(images).toHaveLength(2)
    expect(images[0].content).toBe(PNG)
    expect(images[0].tags).toEqual(['illustration'])
    expect(images[0].meta.illustration).toMatchObject({ mode: 'guided', sourceFragmentId: 'pr-lamp' })
    const passage = await getFragment(dataDir, storyId, 'pr-lamp')
    expect((passage!.meta.visualRefs as unknown[]).length).toBe(2)
  })

  it('attach rejects non-image data', async () => {
    const res = await call(`/stories/${storyId}/images/attach`, {
      method: 'POST', body: JSON.stringify({ fragmentId: 'pr-lamp', dataUrl: 'data:text/plain;base64,QQ==', prompt: 'x', mode: 'guided' }),
    })
    expect(res.status).toBe(422)
  })

  describe('references', () => {
    async function seedCast() {
      await createFragment(dataDir, storyId, { ...prose('im-mara', PNG), type: 'image', name: 'Mara portrait' })
      await createFragment(dataDir, storyId, { ...prose('im-hall', PNG), type: 'image', name: 'Hall' })
      await createFragment(dataDir, storyId, { ...prose('im-extra', PNG), type: 'image', name: 'Extra' })
      await createFragment(dataDir, storyId, {
        ...prose('ch-mara', 'Tall.'), type: 'character', name: 'Mara', meta: { visualRefs: [{ fragmentId: 'im-mara', kind: 'image' }] },
      })
      await createFragment(dataDir, storyId, prose('pr-mara', 'Mara lit the lamp.'))
    }

    it('lists reference candidates for a passage', async () => {
      await seedCast()
      const res = await call(`/stories/${storyId}/images/references?fragmentId=pr-mara`)
      expect(res.status).toBe(200)
      const data = await res.json()
      expect(data.suggested).toEqual(['im-mara'])
      expect(data.sources.map((s: { fragmentId: string }) => s.fragmentId)).toEqual(['ch-mara'])
    })

    it('sends chosen references, capped at the model limit, and names them in the prompt', async () => {
      await configure({ providerId: 'prov-or', modelId: 'img/model' })
      await seedCast()
      generateImagesMock.mockResolvedValue({ images: [{ dataUrl: PNG, mediaType: 'image/png' }] })
      const res = await call(`/stories/${storyId}/images/generate`, {
        method: 'POST',
        body: JSON.stringify({ fragmentId: 'pr-mara', mode: 'freeform', prompt: 'A lamp.', referenceIds: ['im-mara', 'im-hall', 'im-extra'] }),
      })
      const data = await res.json()
      expect(data.referenceIds).toEqual(['im-mara', 'im-hall'])
      const args = generateImagesMock.mock.calls[0][0]
      expect(args.references).toEqual([PNG, PNG])
      expect(args.prompt).toBe('A lamp.\n\nInk wash.\n\nReference images, in order: 1. Mara. 2. Hall.')
    })

    it('sends no references for an empty list, and the defaults when omitted', async () => {
      await configure({ providerId: 'prov-or', modelId: 'img/model' })
      await seedCast()
      generateImagesMock.mockResolvedValue({ images: [{ dataUrl: PNG, mediaType: 'image/png' }] })
      await call(`/stories/${storyId}/images/generate`, {
        method: 'POST', body: JSON.stringify({ fragmentId: 'pr-mara', mode: 'freeform', prompt: 'A lamp.', referenceIds: [] }),
      })
      expect(generateImagesMock.mock.calls[0][0].references).toBeUndefined()
      await call(`/stories/${storyId}/images/generate`, {
        method: 'POST', body: JSON.stringify({ fragmentId: 'pr-mara', mode: 'freeform', prompt: 'A lamp.' }),
      })
      expect(generateImagesMock.mock.calls[1][0].references).toEqual([PNG])
    })

    it('auto uses passage characters and story references', async () => {
      await configure({ providerId: 'prov-or', modelId: 'img/model' })
      await seedCast()
      await call(`/stories/${storyId}/settings`, { method: 'PATCH', body: JSON.stringify({ imageReferences: ['im-hall'] }) })
      writePromptMock.mockResolvedValue('A lamp.')
      generateImagesMock.mockResolvedValue({ images: [{ dataUrl: PNG, mediaType: 'image/png' }] })
      await call(`/stories/${storyId}/images/auto`, { method: 'POST', body: JSON.stringify({ fragmentId: 'pr-mara' }) })
      expect(generateImagesMock.mock.calls[0][0].references).toEqual([PNG, PNG])
      const kept = (await listFragments(dataDir, storyId, 'image')).find((f) => f.tags.includes('illustration'))!
      expect((kept.meta.illustration as { referenceIds?: string[] }).referenceIds).toEqual(['im-mara', 'im-hall'])
    })

    it('uploads a story reference as an image fragment', async () => {
      let res = await call(`/stories/${storyId}/images/references`, {
        method: 'POST', body: JSON.stringify({ dataUrl: PNG, name: 'Palette card' }),
      })
      expect(res.status).toBe(200)
      const data = await res.json()
      expect(data.image).toMatchObject({ type: 'image', name: 'Palette card', tags: ['reference'] })
      expect(data.settings.imageReferences).toEqual([data.image.id])

      res = await call(`/stories/${storyId}/images/references`, {
        method: 'POST', body: JSON.stringify({ dataUrl: 'data:text/plain;base64,QQ==' }),
      })
      expect(res.status).toBe(422)
    })

    it('story settings accept reference ids', async () => {
      const res = await call(`/stories/${storyId}/settings`, { method: 'PATCH', body: JSON.stringify({ imageReferences: ['im-a', 'im-b'] }) })
      expect((await res.json()).settings.imageReferences).toEqual(['im-a', 'im-b'])
    })
  })

  describe('studio drafts', () => {
    beforeEach(async () => {
      await configure({ providerId: 'prov-or', modelId: 'img/model' })
      await createFragment(dataDir, storyId, { ...prose('ch-mara', 'Tall, silver braid.'), type: 'character', name: 'Mara Voss' })
      generateImagesMock.mockResolvedValue({ images: [{ dataUrl: PNG, mediaType: 'image/png' }] })
    })

    const draw = (body: Record<string, unknown>) =>
      call(`/stories/${storyId}/images/generate`, { method: 'POST', body: JSON.stringify(body) })

    it('briefs a character subject with the kind-aware writer and saves a draft', async () => {
      writeImagePromptMock.mockResolvedValue('A tall woman, front, side and back.')
      const res = await draw({ subjectId: 'ch-mara', kind: 'sheet', mode: 'guided', guidance: 'travelling clothes' })
      expect(res.status).toBe(200)
      const { batch } = await res.json()
      expect(writeImagePromptMock).toHaveBeenCalledWith(dataDir, storyId, { subjectId: 'ch-mara', kind: 'sheet', guidance: 'travelling clothes' })
      expect(writePromptMock).not.toHaveBeenCalled()
      expect(batch).toMatchObject({ subjectId: 'ch-mara', kind: 'sheet' })

      const list = await (await call(`/stories/${storyId}/images/drafts`)).json()
      expect(list.batches.map((b: { id: string }) => b.id)).toEqual([batch.id])

      const img = await call(`/stories/${storyId}/images/drafts/${batch.id}/${batch.images[0].key}`)
      expect(img.status).toBe(200)
      expect(img.headers.get('content-type')).toBe('image/png')
    })

    it('reuses the last guided brief when nothing changed, and rebriefs when something did', async () => {
      writeImagePromptMock.mockResolvedValueOnce('Brief one.').mockResolvedValueOnce('Brief two.').mockResolvedValueOnce('Brief three.')
      const first = await (await draw({ subjectId: 'ch-mara', kind: 'portrait', mode: 'guided', guidance: 'rain' })).json()
      const again = await (await draw({ subjectId: 'ch-mara', kind: 'portrait', mode: 'guided', guidance: ' rain ' })).json()
      expect(first.prompt).toBe('Brief one.')
      expect(again.prompt).toBe('Brief one.')
      expect(writeImagePromptMock).toHaveBeenCalledTimes(1)

      // different direction → new brief
      const other = await (await draw({ subjectId: 'ch-mara', kind: 'portrait', mode: 'guided', guidance: 'sun' })).json()
      expect(other.prompt).toBe('Brief two.')

      // subject edited after the brief → new brief
      const mara = (await getFragment(dataDir, storyId, 'ch-mara'))!
      await new Promise((r) => setTimeout(r, 5))
      await call(`/stories/${storyId}/fragments/ch-mara`, {
        method: 'PUT',
        body: JSON.stringify({ name: mara.name, description: mara.description, content: 'Short, red hair.' }),
      })
      const edited = await (await draw({ subjectId: 'ch-mara', kind: 'portrait', mode: 'guided', guidance: 'rain' })).json()
      expect(edited.prompt).toBe('Brief three.')
      expect(writeImagePromptMock).toHaveBeenCalledTimes(3)
    })

    it('defaults the kind from the subject type', async () => {
      writeImagePromptMock.mockResolvedValue('A portrait.')
      const { batch } = await (await draw({ subjectId: 'ch-mara', mode: 'guided' })).json()
      expect(batch.kind).toBe('portrait')
    })

    it('draws with no subject from direction or a prompt, and refuses neither', async () => {
      let res = await draw({ subjectId: null, mode: 'guided' })
      expect(res.status).toBe(422)
      writeImagePromptMock.mockResolvedValue('A brass key.')
      res = await draw({ subjectId: null, kind: 'object', mode: 'guided', guidance: 'a brass key' })
      expect((await res.json()).batch).toMatchObject({ subjectId: null, kind: 'object' })
      res = await draw({ subjectId: null, mode: 'freeform', prompt: 'A moon.' })
      expect((await res.json()).batch).toMatchObject({ subjectId: null, kind: 'free', prompt: 'A moon.' })
    })

    it('keeps a draft onto its subject, onto another fragment, or into Media only', async () => {
      const { batch } = await (await draw({ subjectId: 'ch-mara', mode: 'freeform', prompt: 'Mara.', count: 1 })).json()
      const key = batch.images[0].key
      const keep = (body: Record<string, unknown>) =>
        call(`/stories/${storyId}/images/drafts/${batch.id}/${key}/keep`, { method: 'POST', body: JSON.stringify(body) })

      let res = await keep({})
      expect(res.status).toBe(200)
      let data = await res.json()
      expect(data.image).toMatchObject({ type: 'image', name: 'Mara Voss — portrait', content: PNG })
      expect(data.image.meta.illustration).toMatchObject({ kind: 'portrait', subjectId: 'ch-mara', mode: 'freeform' })
      expect((await getFragment(dataDir, storyId, 'ch-mara'))!.meta.visualRefs).toEqual([{ fragmentId: data.image.id, kind: 'image' }])
      expect(data.batch.images[0]).toMatchObject({ keptAs: data.image.id, attachedTo: 'ch-mara' })

      res = await keep({ attachTo: 'pr-lamp', cover: true })
      data = await res.json()
      const lamp = await getFragment(dataDir, storyId, 'pr-lamp')
      expect((lamp!.meta.visualRefs as Array<{ fragmentId: string }>)[0].fragmentId).toBe(data.image.id)

      res = await keep({ attachTo: null })
      data = await res.json()
      expect(data.target).toBeNull()
      expect(data.batch.images[0].attachedTo).toBeUndefined()
    })

    it('puts a kept image first when asked to make it the cover', async () => {
      const { batch } = await (await draw({ subjectId: 'ch-mara', mode: 'freeform', prompt: 'Mara.' })).json()
      const keep = (cover: boolean) =>
        call(`/stories/${storyId}/images/drafts/${batch.id}/${batch.images[0].key}/keep`, { method: 'POST', body: JSON.stringify({ cover }) })
      const first = (await (await keep(false)).json()).image.id
      const second = (await (await keep(true)).json()).image.id
      const refs = (await getFragment(dataDir, storyId, 'ch-mara'))!.meta.visualRefs as Array<{ fragmentId: string }>
      expect(refs.map((r) => r.fragmentId)).toEqual([second, first])
    })

    it('discards a draft batch', async () => {
      const { batch } = await (await draw({ subjectId: null, mode: 'freeform', prompt: 'A moon.' })).json()
      let res = await call(`/stories/${storyId}/images/drafts/${batch.id}`, { method: 'DELETE' })
      expect(res.status).toBe(200)
      res = await call(`/stories/${storyId}/images/drafts/${batch.id}`, { method: 'DELETE' })
      expect(res.status).toBe(404)
      expect((await (await call(`/stories/${storyId}/images/drafts`)).json()).batches).toEqual([])
    })

    it('drafts a prompt for any subject and kind', async () => {
      writeImagePromptMock.mockResolvedValue('A vaulted hall.')
      const res = await call(`/stories/${storyId}/images/prompt`, {
        method: 'POST', body: JSON.stringify({ subjectId: 'ch-mara', kind: 'portrait' }),
      })
      expect(await res.json()).toEqual({ prompt: 'A vaulted hall.' })
    })
  })

  it('auto writes, draws one, and attaches it', async () => {
    await configure({ providerId: 'prov-or', modelId: 'img/model', defaultAspectRatio: '3:2' })
    writePromptMock.mockResolvedValue('A lamp in the dark.')
    generateImagesMock.mockResolvedValue({ images: [{ dataUrl: PNG, mediaType: 'image/png' }], cost: 0.03 })
    const res = await call(`/stories/${storyId}/images/auto`, { method: 'POST', body: JSON.stringify({ fragmentId: 'pr-lamp' }) })
    expect(res.status).toBe(200)
    const data = await res.json()
    expect(data.image.type).toBe('image')
    expect(generateImagesMock.mock.calls[0][0]).toMatchObject({ count: 1, aspectRatio: '3:2', prompt: 'A lamp in the dark.\n\nInk wash.' })
    const passage = await getFragment(dataDir, storyId, 'pr-lamp')
    expect(passage!.meta.visualRefs).toEqual([{ fragmentId: data.image.id, kind: 'image' }])
  })

  it('story settings accept a house style', async () => {
    const res = await call(`/stories/${storyId}/settings`, { method: 'PATCH', body: JSON.stringify({ imageStyle: '  Oil on linen.  ' }) })
    expect((await res.json()).settings.imageStyle).toBe('Oil on linen.')
  })

  it('story settings accept a house style placement', async () => {
    let res = await call(`/stories/${storyId}/settings`, { method: 'PATCH', body: JSON.stringify({ imageStylePlacement: 'start' }) })
    expect((await res.json()).settings.imageStylePlacement).toBe('start')
    res = await call(`/stories/${storyId}/settings`, { method: 'PATCH', body: JSON.stringify({ imageStylePlacement: 'middle' }) })
    expect(res.status).toBe(422)
  })
})
