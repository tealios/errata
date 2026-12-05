import { briefKey, getCachedBrief, saveBrief } from '../images/briefs'
import { Elysia, t } from 'elysia'
import { getGlobalConfig, updateImageGenerationConfig } from '../config/storage'
import type { GlobalConfig, ProviderConfig } from '../config/schema'
import { createFragment, getFragment, getStory, updateStory } from '../fragments/storage'
import type { Fragment } from '../fragments/schema'
import { generateFragmentId } from '@/lib/fragment-ids'
import { parseImageDataUrl, MAX_ATTACHMENT_BYTES } from '../attachments/storage'
import { withKeyLock } from '../async-lock'
import {
  generateImages,
  getImageModelInfo,
  isOpenRouterProvider,
  listImageModels,
  type ImageModelInfo,
} from '../images/openrouter'
import { defaultKindFor, withHouseStyle, writeIllustrationPrompt, writeImagePrompt } from '../images/prompt'
import { attachIllustration, keepImage } from '../images/attach'
import {
  IMAGE_KINDS,
  deleteDraftBatch,
  getDraftBatch,
  listDraftBatches,
  markDraftKept,
  readDraftImage,
  saveDraftBatch,
  type ImageKind,
} from '../images/drafts'
import {
  defaultReferenceIds,
  loadReferenceCatalog,
  referenceNote,
  resolveReferences,
  type ResolvedReference,
} from '../images/references'
import { createLogger } from '../logging'

const logger = createLogger('images')

const MAX_STORY_REFERENCES = 8

/**
 * The references a run will actually send: the requested ids (or the
 * passage's defaults when none were given), resolved and cut to what the
 * model accepts. Models without reference support get none.
 */
async function pickReferences(
  dataDir: string,
  storyId: string,
  passageId: string | null,
  setup: { provider: ProviderConfig; modelId: string },
  requested?: string[],
): Promise<ResolvedReference[]> {
  const info = await getImageModelInfo(setup.provider, setup.modelId)
  const max = info?.maxReferences ?? 0
  if (max === 0) return []
  const ids = requested ?? await defaultReferenceIds(dataDir, storyId, passageId)
  if (ids.length === 0) return []
  return (await resolveReferences(dataDir, storyId, ids)).slice(0, max)
}

function withReferenceNote(prompt: string, refs: ResolvedReference[]): string {
  const note = referenceNote(refs)
  return note ? `${prompt}\n\n${note}` : prompt
}

/** The story's house style, placed at the start or end of a brief. */
async function applyHouseStyle(dataDir: string, storyId: string, prompt: string): Promise<string> {
  const story = await getStory(dataDir, storyId)
  return withHouseStyle(prompt, story?.settings.imageStyle, story?.settings.imageStylePlacement)
}

export interface ImageGenerationStatus {
  available: boolean
  /** Why the feature is off, when it is. */
  reason?: 'no-provider' | 'provider-missing' | 'provider-disabled' | 'provider-unsupported' | 'no-model'
  config: GlobalConfig['imageGeneration']
  provider: { id: string; name: string } | null
  model: ImageModelInfo | null
  /** Providers that can generate images (OpenRouter, enabled). */
  eligibleProviders: Array<{ id: string; name: string }>
}

function eligibleProviders(config: GlobalConfig): ProviderConfig[] {
  return config.providers.filter((p) => p.enabled && isOpenRouterProvider(p))
}

/** Resolve the configured image provider + model, or explain why there isn't one. */
export function resolveImageSetup(config: GlobalConfig):
  | { ok: true; provider: ProviderConfig; modelId: string }
  | { ok: false; reason: NonNullable<ImageGenerationStatus['reason']> } {
  const { providerId, modelId } = config.imageGeneration
  if (!providerId) return { ok: false, reason: 'no-provider' }
  const provider = config.providers.find((p) => p.id === providerId)
  if (!provider) return { ok: false, reason: 'provider-missing' }
  if (!provider.enabled) return { ok: false, reason: 'provider-disabled' }
  if (!isOpenRouterProvider(provider)) return { ok: false, reason: 'provider-unsupported' }
  if (!modelId) return { ok: false, reason: 'no-model' }
  return { ok: true, provider, modelId }
}

async function requireSetup(dataDir: string) {
  const setup = resolveImageSetup(await getGlobalConfig(dataDir))
  if (!setup.ok) throw new ImageSetupError(setup.reason)
  return setup
}

class ImageSetupError extends Error {
  constructor(public reason: string) {
    super('Image generation is not configured. Choose an image model in Settings → Image Generation.')
  }
}

function fail(set: { status?: number | string }, err: unknown) {
  if (err instanceof ImageSetupError) {
    set.status = 409
    return { error: err.message, reason: err.reason }
  }
  const message = err instanceof Error ? err.message : String(err)
  set.status = /not found/i.test(message) ? 404 : 502
  return { error: message }
}

const Mode = t.Union([t.Literal('auto'), t.Literal('guided'), t.Literal('freeform')])
const MAX_COUNT = 4
const Kind = t.Union(IMAGE_KINDS.map((k) => t.Literal(k)))

export function imageRoutes(dataDir: string) {
  return new Elysia({ detail: { tags: ['Images'] } })
    .get('/config/image-generation', async (): Promise<ImageGenerationStatus> => {
      const config = await getGlobalConfig(dataDir)
      const setup = resolveImageSetup(config)
      const provider = config.providers.find((p) => p.id === config.imageGeneration.providerId) ?? null
      const model = setup.ok ? await getImageModelInfo(setup.provider, setup.modelId) : null
      return {
        available: setup.ok,
        ...(setup.ok ? {} : { reason: setup.reason }),
        config: config.imageGeneration,
        provider: provider ? { id: provider.id, name: provider.name } : null,
        model,
        eligibleProviders: eligibleProviders(config).map((p) => ({ id: p.id, name: p.name })),
      }
    }, { detail: { summary: 'Image generation setup and whether it is usable' } })

    .put('/config/image-generation', async ({ body }) => {
      return updateImageGenerationConfig(dataDir, body)
    }, {
      detail: { summary: 'Update image generation settings' },
      body: t.Object({
        providerId: t.Optional(t.Union([t.String(), t.Null()])),
        modelId: t.Optional(t.Union([t.String(), t.Null()])),
        defaultAspectRatio: t.Optional(t.String()),
        defaultCount: t.Optional(t.Integer({ minimum: 1, maximum: MAX_COUNT })),
      }),
    })

    .get('/config/image-generation/models', async ({ query, set }) => {
      const config = await getGlobalConfig(dataDir)
      const provider = config.providers.find((p) => p.id === query.providerId)
      if (!provider || !isOpenRouterProvider(provider)) {
        set.status = 404
        return { error: 'Choose an OpenRouter provider', models: [] }
      }
      try {
        return { models: await listImageModels(provider) }
      } catch (err) {
        set.status = 502
        return { error: err instanceof Error ? err.message : String(err), models: [] }
      }
    }, {
      detail: { summary: 'List image models for a provider' },
      query: t.Object({ providerId: t.String() }),
    })

    .post('/stories/:storyId/images/prompt', async ({ params, body, set }) => {
      try {
        const subjectId = body.subjectId !== undefined ? body.subjectId : body.fragmentId ?? null
        const subject = subjectId ? await getFragment(dataDir, params.storyId, subjectId) : null
        if (subjectId && !subject) throw new Error('Subject not found')
        const kind = (body.kind ?? defaultKindFor(subject?.type)) as ImageKind
        const prompt = subject?.type === 'prose' && kind === 'scene'
          ? await writeIllustrationPrompt(dataDir, params.storyId, subject.id, body.guidance)
          : await writeImagePrompt(dataDir, params.storyId, { subjectId, kind, guidance: body.guidance })
        return { prompt }
      } catch (err) {
        return fail(set, err)
      }
    }, {
      detail: { summary: 'Have the librarian write an image prompt for a subject' },
      body: t.Object({
        /** Legacy name for subjectId. */
        fragmentId: t.Optional(t.String()),
        subjectId: t.Optional(t.Union([t.String(), t.Null()])),
        kind: t.Optional(Kind),
        guidance: t.Optional(t.String()),
      }),
    })

    .post('/stories/:storyId/images/generate', async ({ params, body, set }) => {
      const requestLogger = logger.child({ storyId: params.storyId })
      try {
        const setup = await requireSetup(dataDir)
        const subjectId = body.subjectId !== undefined ? body.subjectId : body.fragmentId ?? null
        const subject = subjectId ? await getFragment(dataDir, params.storyId, subjectId) : null
        if (subjectId && !subject) throw new Error('Subject not found')
        const kind = (body.kind ?? defaultKindFor(subject?.type)) as ImageKind
        const mode = body.mode === 'freeform' ? 'freeform' : 'guided'

        let prompt = body.prompt?.trim() ?? ''
        if (mode === 'freeform' && !prompt) {
          set.status = 422
          return { error: 'Write a prompt first' }
        }
        if (!prompt) {
          if (!subject && !body.guidance?.trim()) {
            set.status = 422
            return { error: 'Choose a subject or give a direction' }
          }
          // Nothing changed since the last brief (same subject, kind, direction;
          // subject not edited since) → draw from that brief again.
          const key = briefKey(subjectId, kind, body.guidance)
          prompt = await getCachedBrief(dataDir, params.storyId, key, subject?.updatedAt ?? null) ?? ''
          if (!prompt) {
            prompt = subject?.type === 'prose' && kind === 'scene'
              ? await writeIllustrationPrompt(dataDir, params.storyId, subject.id, body.guidance)
              : await writeImagePrompt(dataDir, params.storyId, { subjectId, kind, guidance: body.guidance })
            await saveBrief(dataDir, params.storyId, key, prompt)
          }
        }

        // `prompt` is the brief the author sees and edits; `sentPrompt` is what
        // the model gets, with the house style at the story's chosen end.
        const styledPrompt = body.applyStyle === false ? prompt : await applyHouseStyle(dataDir, params.storyId, prompt)
        const styled = styledPrompt !== prompt
        const refs = await pickReferences(dataDir, params.storyId, subjectId, setup, body.referenceIds)
        const sentPrompt = withReferenceNote(styledPrompt, refs)

        const count = Math.min(MAX_COUNT, Math.max(1, body.count ?? 1))
        requestLogger.info('Generating images', { subjectId, kind, mode, count, modelId: setup.modelId })
        const result = await generateImages({
          provider: setup.provider,
          modelId: setup.modelId,
          prompt: sentPrompt,
          count,
          aspectRatio: body.aspectRatio,
          ...(refs.length > 0 ? { references: refs.map((r) => r.url) } : {}),
        })
        const batch = await saveDraftBatch(dataDir, params.storyId, {
          subjectId,
          kind,
          mode,
          prompt,
          sentPrompt,
          styled,
          applyStyle: body.applyStyle !== false,
          ...(body.guidance?.trim() ? { guidance: body.guidance.trim() } : {}),
          modelId: setup.modelId,
          ...(body.aspectRatio ? { aspectRatio: body.aspectRatio } : {}),
          count,
          referenceIds: refs.map((r) => r.id),
          ...(result.cost !== undefined ? { cost: result.cost } : {}),
        }, result.images)
        return { batch, prompt, sentPrompt, styled, referenceIds: batch.referenceIds, modelId: setup.modelId }
      } catch (err) {
        requestLogger.warn('Image generation failed', { error: err instanceof Error ? err.message : String(err) })
        return fail(set, err)
      }
    }, {
      detail: { summary: 'Generate draft images for a subject (or none) and save them as drafts' },
      body: t.Object({
        /** Legacy name for subjectId. */
        fragmentId: t.Optional(t.String()),
        subjectId: t.Optional(t.Union([t.String(), t.Null()])),
        kind: t.Optional(Kind),
        mode: Mode,
        guidance: t.Optional(t.String()),
        prompt: t.Optional(t.String()),
        applyStyle: t.Optional(t.Boolean()),
        /** Image fragment ids. Omit for the subject's defaults; [] for none. */
        referenceIds: t.Optional(t.Array(t.String(), { maxItems: 16 })),
        count: t.Optional(t.Integer({ minimum: 1, maximum: MAX_COUNT })),
        aspectRatio: t.Optional(t.String()),
      }),
    })

    .get('/stories/:storyId/images/drafts', async ({ params }) => ({
      batches: await listDraftBatches(dataDir, params.storyId),
    }), { detail: { summary: 'List unkept and kept image drafts, newest first' } })

    .get('/stories/:storyId/images/drafts/:batchId/:key', async ({ params, set }) => {
      const image = await readDraftImage(dataDir, params.storyId, params.batchId, params.key)
      if (!image) {
        set.status = 404
        return { error: 'Draft not found' }
      }
      return new Response(Buffer.from(image.bytes), {
        headers: { 'Content-Type': image.mediaType, 'Cache-Control': 'private, max-age=31536000, immutable' },
      })
    }, { detail: { summary: 'One draft image' } })

    .post('/stories/:storyId/images/drafts/:batchId/:key/keep', async ({ params, body, set }) => {
      try {
        const batch = await getDraftBatch(dataDir, params.storyId, params.batchId)
        const image = await readDraftImage(dataDir, params.storyId, params.batchId, params.key)
        if (!batch || !image) {
          set.status = 404
          return { error: 'Draft not found' }
        }
        const attachTo = body.attachTo !== undefined ? body.attachTo : batch.subjectId
        const kept = await keepImage(dataDir, params.storyId, image.dataUrl, {
          prompt: batch.sentPrompt || batch.prompt,
          modelId: batch.modelId,
          mode: batch.mode,
          kind: batch.kind,
          aspectRatio: batch.aspectRatio,
          guidance: batch.guidance,
          referenceIds: batch.referenceIds,
          subjectId: batch.subjectId,
          attachTo,
          cover: body.cover,
        })
        const updated = await markDraftKept(dataDir, params.storyId, params.batchId, params.key, {
          fragmentId: kept.image.id,
          ...(kept.target ? { attachedTo: kept.target.id } : {}),
        })
        return { image: kept.image, target: kept.target, batch: updated }
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        set.status = /not found/i.test(message) ? 404 : 422
        return { error: message }
      }
    }, {
      detail: { summary: 'Keep a draft: save it as an image fragment, linked to its subject, another fragment, or nothing' },
      body: t.Object({
        /** Fragment to link it to. Omit for the draft's subject; null for Media only. */
        attachTo: t.Optional(t.Union([t.String(), t.Null()])),
        cover: t.Optional(t.Boolean()),
      }),
    })

    .delete('/stories/:storyId/images/drafts/:batchId', async ({ params, set }) => {
      if (!(await deleteDraftBatch(dataDir, params.storyId, params.batchId))) {
        set.status = 404
        return { error: 'Draft not found' }
      }
      return { ok: true }
    }, { detail: { summary: 'Discard a draft batch and its images' } })

    .post('/stories/:storyId/images/attach', async ({ params, body, set }) => {
      try {
        const config = await getGlobalConfig(dataDir)
        return await attachIllustration(dataDir, params.storyId, body.dataUrl, {
          prompt: body.prompt,
          modelId: body.modelId ?? config.imageGeneration.modelId ?? 'unknown',
          mode: body.mode,
          aspectRatio: body.aspectRatio,
          guidance: body.guidance,
          referenceIds: body.referenceIds,
          sourceFragmentId: body.fragmentId,
        })
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        set.status = /not found/i.test(message) ? 404 : 422
        return { error: message }
      }
    }, {
      detail: { summary: 'Keep a generated illustration: save it as an image fragment and link it to the passage' },
      body: t.Object({
        fragmentId: t.String(),
        dataUrl: t.String(),
        prompt: t.String(),
        mode: Mode,
        modelId: t.Optional(t.String()),
        aspectRatio: t.Optional(t.String()),
        guidance: t.Optional(t.String()),
        referenceIds: t.Optional(t.Array(t.String())),
      }),
    })

    .get('/stories/:storyId/images/references', async ({ params, query, set }) => {
      try {
        return await loadReferenceCatalog(dataDir, params.storyId, query.fragmentId || undefined)
      } catch (err) {
        return fail(set, err)
      }
    }, {
      detail: { summary: 'Images usable as illustration references: story references and images linked to fragments' },
      query: t.Object({ fragmentId: t.Optional(t.String()) }),
    })

    .post('/stories/:storyId/images/references', async ({ params, body, set }) => {
      const parsed = parseImageDataUrl(body.dataUrl)
      if (!parsed || parsed.bytes.length > MAX_ATTACHMENT_BYTES) {
        set.status = 422
        return { error: parsed ? 'Image too large (10 MB max)' : 'Use a PNG, JPEG, WebP or GIF image' }
      }
      return withKeyLock(`story-settings:${params.storyId}`, async () => {
        const story = await getStory(dataDir, params.storyId)
        if (!story) {
          set.status = 404
          return { error: 'Story not found' }
        }
        const current = story.settings.imageReferences ?? []
        if (current.length >= MAX_STORY_REFERENCES) {
          set.status = 422
          return { error: `A story holds up to ${MAX_STORY_REFERENCES} reference images` }
        }
        const now = new Date().toISOString()
        const image: Fragment = {
          id: generateFragmentId('image'),
          type: 'image',
          name: body.name?.trim().slice(0, 100) || 'Reference image',
          description: 'Reference image for illustrations.',
          content: body.dataUrl,
          tags: ['reference'],
          refs: [],
          sticky: false,
          placement: 'user',
          createdAt: now,
          updatedAt: now,
          order: 0,
          meta: {},
          archived: false,
          version: 1,
          versions: [],
        }
        await createFragment(dataDir, params.storyId, image)
        const settings = { ...story.settings, imageReferences: [...current, image.id] }
        await updateStory(dataDir, { ...story, settings, updatedAt: now })
        return { image, settings }
      })
    }, {
      detail: { summary: 'Upload a story reference image (saved as an image fragment)' },
      body: t.Object({ dataUrl: t.String(), name: t.Optional(t.String({ maxLength: 200 })) }),
    })

    .post('/stories/:storyId/images/auto', async ({ params, body, set }) => {
      const requestLogger = logger.child({ storyId: params.storyId })
      try {
        const setup = await requireSetup(dataDir)
        const config = await getGlobalConfig(dataDir)
        const brief = await writeIllustrationPrompt(dataDir, params.storyId, body.fragmentId)
        const refs = await pickReferences(dataDir, params.storyId, body.fragmentId, setup)
        const prompt = withReferenceNote(await applyHouseStyle(dataDir, params.storyId, brief), refs)
        const aspectRatio = config.imageGeneration.defaultAspectRatio
        requestLogger.info('Auto-illustrating', { fragmentId: body.fragmentId, modelId: setup.modelId })
        const { images, cost } = await generateImages({
          provider: setup.provider,
          modelId: setup.modelId,
          prompt,
          count: 1,
          aspectRatio,
          ...(refs.length > 0 ? { references: refs.map((r) => r.url) } : {}),
        })
        const attached = await attachIllustration(dataDir, params.storyId, images[0].dataUrl, {
          prompt,
          modelId: setup.modelId,
          mode: 'auto',
          aspectRatio,
          sourceFragmentId: body.fragmentId,
          referenceIds: refs.map((r) => r.id),
        })
        return { ...attached, prompt, ...(cost !== undefined ? { cost } : {}) }
      } catch (err) {
        requestLogger.warn('Auto-illustration failed', { error: err instanceof Error ? err.message : String(err) })
        return fail(set, err)
      }
    }, {
      detail: { summary: 'Write a prompt, generate one illustration and attach it to the passage' },
      body: t.Object({ fragmentId: t.String() }),
    })
}
