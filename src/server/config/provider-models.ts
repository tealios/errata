import { isGeminiProvider, normalizeGeminiBaseURL, isGeminiChatModel } from '../llm/gemini'

export const OPENROUTER_FREE_MODEL_ID = 'openrouter/free'

export interface ProviderModelInfo {
  id: string
  owned_by?: string
  isFree: boolean
  /**
   * Whether the provider says this model accepts image input. Undefined when
   * the provider's model list carries no modality information.
   */
  supportsImages?: boolean
}

interface ProviderLike {
  preset?: string
  baseURL: string
  apiKey: string
  customHeaders?: Record<string, string>
}

interface RawModel {
  id: string
  owned_by?: string
  pricing?: { prompt?: string; completion?: string }
  /** OpenRouter */
  architecture?: { input_modalities?: string[]; modality?: string }
  /** Some OpenAI-compatible hosts (e.g. vLLM forks, LiteLLM) */
  input_modalities?: string[]
  capabilities?: { vision?: boolean } | string[]
  /** Moonshot / Kimi */
  supports_image_in?: boolean
  modalities?: { input?: string[] }
}

export function isOpenRouterProvider(provider: { preset?: string; baseURL: string }) {
  return provider.preset === 'openrouter' || provider.baseURL.includes('openrouter.ai')
}

export async function fetchProviderModels(provider: ProviderLike): Promise<{ models: ProviderModelInfo[]; error?: string }> {
  if (isGeminiProvider(provider)) {
    const base = normalizeGeminiBaseURL(provider.baseURL)
    const res = await fetch(`${base}/models`, {
      headers: {
        'x-goog-api-key': provider.apiKey,
        ...(provider.customHeaders ?? {}),
      },
    })
    if (!res.ok) {
      const text = await res.text().catch(() => res.statusText)
      return { models: [], error: `Failed to fetch models: ${res.status} ${text}` }
    }
    const json = await res.json() as {
      models?: Array<{ name?: string; supportedGenerationMethods?: string[] }>
    }
    const models = (json.models ?? [])
      .filter(model => model.name && model.supportedGenerationMethods?.includes('generateContent') && isGeminiChatModel(model.name))
      .map(model => ({
        id: model.name!.replace(/^models\//, ''),
        owned_by: 'google',
        isFree: false,
        // Every Gemini chat model takes image input.
        supportsImages: true,
      }))
      .sort((a, b) => a.id.localeCompare(b.id))
    return { models }
  }

  const base = provider.baseURL.replace(/\/+$/, '')

  const url = /\/v\d+$/.test(base) ? `${base}/models` : `${base}/v1/models`
  const res = await fetch(url, {
    headers: {
      'Authorization': `Bearer ${provider.apiKey}`,
      ...(provider.customHeaders ?? {}),
    },
  })
  if (!res.ok) {
    const text = await res.text().catch(() => res.statusText)
    return { models: [], error: `Failed to fetch models: ${res.status} ${text}` }
  }
  const json = await res.json() as { data?: RawModel[] }
  return { models: normalizeModels(json.data ?? [], provider) }
}

function isFreeModel(model: RawModel) {
  return model.id === OPENROUTER_FREE_MODEL_ID
    || model.id.endsWith(':free')
    || (model.pricing?.prompt === '0' && model.pricing?.completion === '0')
}

/** Read image support from whatever modality metadata the provider returned. */
export function readImageSupport(model: RawModel): boolean | undefined {
  if (typeof model.supports_image_in === 'boolean') return model.supports_image_in
  const modalities = model.architecture?.input_modalities ?? model.input_modalities ?? model.modalities?.input
  if (Array.isArray(modalities)) return modalities.includes('image')
  if (typeof model.architecture?.modality === 'string') {
    // OpenRouter's older shape: "text+image->text"
    const input = model.architecture.modality.split('->')[0] ?? ''
    return input.split('+').includes('image')
  }
  if (Array.isArray(model.capabilities)) return model.capabilities.includes('vision')
  if (model.capabilities && typeof model.capabilities.vision === 'boolean') return model.capabilities.vision
  return undefined
}

export function normalizeModels(
  rawModels: RawModel[],
  provider: { preset?: string; baseURL: string },
): ProviderModelInfo[] {
  const models: ProviderModelInfo[] = rawModels.map((m) => {
    const supportsImages = readImageSupport(m)
    return {
      id: m.id,
      owned_by: m.owned_by,
      isFree: isFreeModel(m),
      ...(supportsImages !== undefined ? { supportsImages } : {}),
    }
  })

  if (isOpenRouterProvider(provider) && !models.some((m) => m.id === OPENROUTER_FREE_MODEL_ID)) {
    models.push({ id: OPENROUTER_FREE_MODEL_ID, owned_by: 'openrouter', isFree: true })
  }

  models.sort((a, b) => {
    if (a.id === OPENROUTER_FREE_MODEL_ID) return -1
    if (b.id === OPENROUTER_FREE_MODEL_ID) return 1
    if (a.isFree !== b.isFree) return a.isFree ? -1 : 1
    return a.id.localeCompare(b.id)
  })

  return models
}
