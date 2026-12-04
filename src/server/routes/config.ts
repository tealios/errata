import { fetchOpenRouterCatalog } from '../config/openrouter-catalog'
import { Elysia, t } from 'elysia'
import {
  getGlobalConfigSafe,
  addProvider,
  updateProvider as updateProviderConfig,
  deleteProvider as deleteProviderConfig,
  duplicateProvider as duplicateProviderConfig,
  getGlobalConfig,
  saveGlobalConfig,
  getProvider,
  maskApiKey,
} from '../config/storage'
import { ProviderConfigSchema } from '../config/schema'
import { isGeminiProvider, normalizeGeminiBaseURL, minimalGeminiThinking } from '../llm/gemini'
import { fetchProviderModels } from '../config/provider-models'
import {
  createOpenRouterOAuthAuthorizationUrl,
  ensureOpenRouterOAuthCallbackBridge,
  exchangeAndSaveOpenRouterOAuthCode,
} from '../openrouter-oauth-callback'

function maskConfigProviders<T extends { providers: Array<{ apiKey: string }> }>(config: T): T {
  return {
    ...config,
    providers: config.providers.map((p) => ({
      ...p,
      apiKey: maskApiKey(p.apiKey),
    })),
  }
}

export function configRoutes(dataDir: string) {
  return new Elysia({ detail: { tags: ['Config'] } })
    .get('/config/providers', async () => {
      return getGlobalConfigSafe(dataDir)
    }, {
      detail: { summary: 'Get global config with masked API keys' },
    })

    .post('/config/providers', async ({ body }) => {
      const id = `prov-${Date.now().toString(36)}`
      const provider = ProviderConfigSchema.parse({
        id,
        name: body.name,
        preset: body.preset ?? 'custom',
        baseURL: body.baseURL,
        apiKey: body.apiKey,
        defaultModel: body.defaultModel,
        enabled: true,
        customHeaders: body.customHeaders ?? {},
        temperature: body.temperature,
        createdAt: new Date().toISOString(),
      })
      const config = await addProvider(dataDir, provider)
      return maskConfigProviders(config)
    }, {
      detail: { summary: 'Add a new provider' },
      body: t.Object({
        name: t.String(),
        preset: t.Optional(t.String()),
        baseURL: t.String(),
        apiKey: t.String(),
        defaultModel: t.String(),
        customHeaders: t.Optional(t.Record(t.String(), t.String())),
        temperature: t.Optional(t.Number()),
      }),
    })

    .put('/config/providers/:providerId', async ({ params, body }) => {
      const updates: Record<string, unknown> = {}
      if (body.name !== undefined) updates.name = body.name
      if (body.baseURL !== undefined) updates.baseURL = body.baseURL
      if (body.apiKey !== undefined) updates.apiKey = body.apiKey
      if (body.defaultModel !== undefined) updates.defaultModel = body.defaultModel
      if (body.enabled !== undefined) updates.enabled = body.enabled
      if (body.customHeaders !== undefined) updates.customHeaders = body.customHeaders
      if (body.temperature !== undefined) updates.temperature = body.temperature
      const config = await updateProviderConfig(dataDir, params.providerId, updates)
      return maskConfigProviders(config)
    }, {
      detail: { summary: 'Update a provider' },
      body: t.Object({
        name: t.Optional(t.String()),
        baseURL: t.Optional(t.String()),
        apiKey: t.Optional(t.String()),
        defaultModel: t.Optional(t.String()),
        enabled: t.Optional(t.Boolean()),
        customHeaders: t.Optional(t.Record(t.String(), t.String())),
        temperature: t.Optional(t.Union([t.Number(), t.Null()])),
      }),
    })

    .put('/config/providers/:providerId/model-capabilities', async ({ params, body, set }) => {
      const provider = await getProvider(dataDir, params.providerId)
      if (!provider) {
        set.status = 404
        return { error: 'Provider not found' }
      }
      const modelCapabilities = { ...(provider.modelCapabilities ?? {}) }
      if (body.images === null) {
        delete modelCapabilities[body.modelId]
      } else {
        modelCapabilities[body.modelId] = { ...(modelCapabilities[body.modelId] ?? {}), images: body.images }
      }
      const config = await updateProviderConfig(dataDir, params.providerId, { modelCapabilities })
      return maskConfigProviders(config)
    }, {
      detail: { summary: 'Override whether a model accepts images (null clears the override)' },
      body: t.Object({
        modelId: t.String({ minLength: 1 }),
        images: t.Union([t.Boolean(), t.Null()]),
      }),
    })

    .delete('/config/providers/:providerId', async ({ params }) => {
      const config = await deleteProviderConfig(dataDir, params.providerId)
      return maskConfigProviders(config)
    }, {
      detail: { summary: 'Delete a provider' },
    })

    .post('/config/providers/:providerId/duplicate', async ({ params }) => {
      const config = await duplicateProviderConfig(dataDir, params.providerId)
      return maskConfigProviders(config)
    }, {
      detail: { summary: 'Duplicate a provider' },
    })

    .patch('/config/default-provider', async ({ body }) => {
      const config = await getGlobalConfig(dataDir)
      config.defaultProviderId = body.providerId
      await saveGlobalConfig(dataDir, config)
      return { ok: true, defaultProviderId: body.providerId }
    }, {
      detail: { summary: 'Set the default provider' },
      body: t.Object({
        providerId: t.Union([t.String(), t.Null()]),
      }),
    })

    .get('/config/providers/:providerId/models', async ({ params, set }) => {
      const provider = await getProvider(dataDir, params.providerId)
      if (!provider) {
        set.status = 404
        return { models: [], error: 'Provider not found' }
      }
      try {
        return await fetchProviderModels(provider)
      } catch (err) {
        return { models: [], error: err instanceof Error ? err.message : 'Unknown error fetching models' }
      }
    }, {
      detail: { summary: 'List models from a provider' },
    })

    // Fetch models with arbitrary credentials (for unsaved providers, avoids CORS)
    // OpenRouter's public model catalogue, for model ID autocomplete
    .get('/config/openrouter/models', async ({ set }) => {
      try {
        return { models: await fetchOpenRouterCatalog() }
      } catch (err) {
        set.status = 502
        return { models: [], error: err instanceof Error ? err.message : 'Could not load OpenRouter models' }
      }
    }, { detail: { summary: 'List OpenRouter catalogue models (public, cached)' } })

    .post('/config/test-models', async ({ body }) => {
      try {
        return await fetchProviderModels(body)
      } catch (err) {
        return { models: [], error: err instanceof Error ? err.message : 'Unknown error fetching models' }
      }
    }, {
      detail: { summary: 'Fetch models with arbitrary credentials' },
      body: t.Object({
        baseURL: t.String(),
        apiKey: t.String(),
        preset: t.Optional(t.String()),
        customHeaders: t.Optional(t.Record(t.String(), t.String())),
      }),
    })

    // Test a provider by sending a short chat completion
    // Can use either providerId (reads stored credentials) or inline baseURL+apiKey
    .post('/config/test-connection', async ({ body }) => {
      let baseURL = body.baseURL
      let apiKey = body.apiKey
      let customHeaders = body.customHeaders ?? {}
      let preset = body.preset

      // If providerId is given, use stored credentials as fallback
      if (body.providerId) {
        const stored = await getProvider(dataDir, body.providerId)
        if (stored) {
          if (!baseURL) baseURL = stored.baseURL
          if (!apiKey) apiKey = stored.apiKey
          if (Object.keys(customHeaders).length === 0) customHeaders = stored.customHeaders ?? {}
          if (!preset) preset = stored.preset
        }
      }

      if (!baseURL || !apiKey || !body.model) {
        return { ok: false, error: 'Base URL, API key, and model are required' }
      }

      const started = Date.now()
      try {
        if (isGeminiProvider({ preset, baseURL })) {
          const base = normalizeGeminiBaseURL(baseURL)
          const model = body.model.replace(/^models\//, '')
          const res = await fetch(`${base}/models/${encodeURIComponent(model)}:generateContent`, {
            method: 'POST',
            headers: {
              'x-goog-api-key': apiKey,
              'Content-Type': 'application/json',
              ...customHeaders,
            },
            body: JSON.stringify({
              contents: [{ role: 'user', parts: [{ text: 'Hello! (keep your response short)' }] }],
              // Thinking models spend their whole budget on thoughts at default
              // levels and return an empty reply; use the family's floor instead.
              generationConfig: { maxOutputTokens: 256, thinkingConfig: minimalGeminiThinking(model) },
            }),
          })
          if (!res.ok) {
            const text = await res.text().catch(() => res.statusText)
            return { ok: false, error: `${res.status} ${text}` }
          }
          const json = await res.json() as {
            candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>
          }
          const reply = json.candidates?.[0]?.content?.parts
            ?.map(part => part.text ?? '')
            .join('') ?? ''
          return { ok: true, reply: reply.trim(), elapsedMs: Date.now() - started }
        }

        const base = baseURL.replace(/\/+$/, '')

        const url = /\/v\d+$/.test(base) ? `${base}/chat/completions` : `${base}/v1/chat/completions`
        const res = await fetch(url, {
          method: 'POST',
          headers: {
            'Authorization': `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
            ...customHeaders,
          },
          body: JSON.stringify({
            model: body.model,
            messages: [{ role: 'user', content: 'Hello! (keep your response short)' }],
            // Reasoning models think before answering; 64 tokens often ran out
            // before any reply text and the test came back blank.
            max_tokens: 512,
          }),
        })
        if (!res.ok) {
          const text = await res.text().catch(() => res.statusText)
          return { ok: false, error: `${res.status} ${text}` }
        }
        const json = await res.json() as {
          choices?: Array<{ message?: { content?: string | null; reasoning?: string | null; reasoning_content?: string | null } }>
        }
        const message = json.choices?.[0]?.message
        const reply = (message?.content ?? '').trim()
        const reasoned = Boolean((message?.reasoning ?? message?.reasoning_content ?? '').trim())
        return { ok: true, reply, elapsedMs: Date.now() - started, ...(!reply && reasoned ? { thinkingOnly: true } : {}) }
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : 'Connection failed' }
      }
    }, {
      detail: { summary: 'Test provider connection' },
      body: t.Object({
        providerId: t.Optional(t.String()),
        baseURL: t.Optional(t.String()),
        apiKey: t.Optional(t.String()),
        model: t.String(),
        preset: t.Optional(t.String()),
        customHeaders: t.Optional(t.Record(t.String(), t.String())),
      }),
    })

    .post('/config/openrouter/oauth/start', async () => {
      await ensureOpenRouterOAuthCallbackBridge()
      return createOpenRouterOAuthAuthorizationUrl(dataDir)
    }, {
      detail: { summary: 'Create an OpenRouter OAuth authorization URL' },
    })

    .post('/config/openrouter/oauth/exchange', async ({ body, set }) => {
      try {
        const config = await exchangeAndSaveOpenRouterOAuthCode(dataDir, body.code, body.codeVerifier)
        return maskConfigProviders(config)
      } catch (err) {
        set.status = 502
        return { error: err instanceof Error ? err.message : 'OpenRouter OAuth exchange failed' }
      }
    }, {
      detail: { summary: 'Exchange an OpenRouter OAuth code for a provider API key' },
      body: t.Object({
        code: t.String(),
        codeVerifier: t.String(),
        codeChallengeMethod: t.Optional(t.Union([t.Literal('S256'), t.Literal('plain')])),
      }),
    })
}
