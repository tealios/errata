import { Elysia, t } from 'elysia'
import { getGlobalConfig, updateImageGenerationConfig } from '../config/storage'
import type { GlobalConfig, ProviderConfig } from '../config/schema'
import { getFragment, getStory } from '../fragments/storage'
import {
  generateImages,
  getImageModelInfo,
  isOpenRouterProvider,
  listImageModels,
  type ImageModelInfo,
} from '../images/openrouter'
import { withHouseStyle, writeIllustrationPrompt } from '../images/prompt'
import { attachIllustration } from '../images/attach'
import { createLogger } from '../logging'

const logger = createLogger('images')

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
        const prompt = await writeIllustrationPrompt(dataDir, params.storyId, body.fragmentId, body.guidance)
        return { prompt }
      } catch (err) {
        return fail(set, err)
      }
    }, {
      detail: { summary: 'Have the librarian write an illustration prompt for a passage' },
      body: t.Object({ fragmentId: t.String(), guidance: t.Optional(t.String()) }),
    })

    .post('/stories/:storyId/images/generate', async ({ params, body, set }) => {
      const requestLogger = logger.child({ storyId: params.storyId })
      try {
        const setup = await requireSetup(dataDir)
        const passage = await getFragment(dataDir, params.storyId, body.fragmentId)
        if (!passage) throw new Error('Passage not found')

        let prompt = body.prompt?.trim() ?? ''
        if (body.mode === 'freeform' && !prompt) {
          set.status = 422
          return { error: 'Write a prompt first' }
        }
        if (!prompt) {
          prompt = await writeIllustrationPrompt(dataDir, params.storyId, body.fragmentId, body.guidance)
        }

        // `prompt` is the brief the author sees and edits; `sentPrompt` is what
        // the model gets, with the house style at the story's chosen end.
        const sentPrompt = body.applyStyle === false ? prompt : await applyHouseStyle(dataDir, params.storyId, prompt)
        const styled = sentPrompt !== prompt

        const count = Math.min(MAX_COUNT, Math.max(1, body.count ?? 1))
        requestLogger.info('Generating illustrations', { fragmentId: body.fragmentId, mode: body.mode, count, modelId: setup.modelId })
        const result = await generateImages({
          provider: setup.provider,
          modelId: setup.modelId,
          prompt: sentPrompt,
          count,
          aspectRatio: body.aspectRatio,
        })
        return { prompt, sentPrompt, styled, modelId: setup.modelId, ...result }
      } catch (err) {
        requestLogger.warn('Illustration failed', { error: err instanceof Error ? err.message : String(err) })
        return fail(set, err)
      }
    }, {
      detail: { summary: 'Generate candidate illustrations for a passage' },
      body: t.Object({
        fragmentId: t.String(),
        mode: Mode,
        guidance: t.Optional(t.String()),
        prompt: t.Optional(t.String()),
        applyStyle: t.Optional(t.Boolean()),
        count: t.Optional(t.Integer({ minimum: 1, maximum: MAX_COUNT })),
        aspectRatio: t.Optional(t.String()),
      }),
    })

    .post('/stories/:storyId/images/attach', async ({ params, body, set }) => {
      try {
        const config = await getGlobalConfig(dataDir)
        return await attachIllustration(dataDir, params.storyId, body.dataUrl, {
          prompt: body.prompt,
          modelId: body.modelId ?? config.imageGeneration.modelId ?? 'unknown',
          mode: body.mode,
          aspectRatio: body.aspectRatio,
          guidance: body.guidance,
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
      }),
    })

    .post('/stories/:storyId/images/auto', async ({ params, body, set }) => {
      const requestLogger = logger.child({ storyId: params.storyId })
      try {
        const setup = await requireSetup(dataDir)
        const config = await getGlobalConfig(dataDir)
        const brief = await writeIllustrationPrompt(dataDir, params.storyId, body.fragmentId)
        const prompt = await applyHouseStyle(dataDir, params.storyId, brief)
        const aspectRatio = config.imageGeneration.defaultAspectRatio
        requestLogger.info('Auto-illustrating', { fragmentId: body.fragmentId, modelId: setup.modelId })
        const { images, cost } = await generateImages({
          provider: setup.provider,
          modelId: setup.modelId,
          prompt,
          count: 1,
          aspectRatio,
        })
        const attached = await attachIllustration(dataDir, params.storyId, images[0].dataUrl, {
          prompt,
          modelId: setup.modelId,
          mode: 'auto',
          aspectRatio,
          sourceFragmentId: body.fragmentId,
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
