/**
 * Does a model accept image input?
 *
 * Resolution order:
 *  1. The user's per-model override on the provider (`modelCapabilities`).
 *  2. The provider's own model metadata (OpenRouter `input_modalities`,
 *     native Gemini), fetched once and cached.
 *  3. A conservative id-based heuristic for well-known vision families.
 *
 * Unknown models default to "no" — the composer offers a one-click override.
 */

import type { ProviderConfig } from '../config/schema'
import { getGlobalConfig } from '../config/storage'
import { fetchProviderModels, type ProviderModelInfo } from '../config/provider-models'
import { isGeminiProvider } from './gemini'
import { getModel } from './client'

export type ImageSupportSource = 'override' | 'provider' | 'heuristic' | 'none'

export interface ModelImageSupport {
  images: boolean
  source: ImageSupportSource
}

const VISION_PATTERNS: RegExp[] = [
  /gpt-4o/,
  /gpt-4\.1/,
  /gpt-4-turbo/,
  /gpt-4-vision/,
  /gpt-5/,
  /(^|\/)o3(?!-mini)/,
  /(^|\/)o4-mini/,
  /claude-3/,
  /claude-(sonnet|opus|haiku)-[4-9]/,
  /claude-[4-9]/,
  /gemini/,
  /gemma-3/,
  /pixtral/,
  /llava/,
  /-vl\b|-vl-|vl-|\bvl\b/,
  /vision/,
  /glm-\d+(\.\d+)?v/,
  /grok-(2-vision|4)/,
  /llama-4/,
  /mistral-(small-3\.[12]|medium-3)/,
  /kimi-(vl|k2\.[5-9]|for-coding)/,
  /minicpm-v/,
]

export function heuristicImageSupport(modelId: string): boolean {
  const id = modelId.toLowerCase()
  return VISION_PATTERNS.some(re => re.test(id))
}

const METADATA_TTL_MS = 10 * 60 * 1000
const metadataCache = new Map<string, { at: number; models: Map<string, ProviderModelInfo> | null }>()

/** Test hook. */
export function clearModelMetadataCache(): void {
  metadataCache.clear()
}

async function providerModelMetadata(provider: ProviderConfig): Promise<Map<string, ProviderModelInfo> | null> {
  const key = `${provider.id}|${provider.baseURL}`
  const cached = metadataCache.get(key)
  if (cached && Date.now() - cached.at < METADATA_TTL_MS) return cached.models
  let models: Map<string, ProviderModelInfo> | null = null
  try {
    const result = await fetchProviderModels(provider)
    if (!result.error) models = new Map(result.models.map(m => [m.id, m]))
  } catch {
    models = null
  }
  metadataCache.set(key, { at: Date.now(), models })
  return models
}

export async function resolveImageSupport(provider: ProviderConfig | undefined, modelId: string): Promise<ModelImageSupport> {
  const override = provider?.modelCapabilities?.[modelId]?.images
  if (typeof override === 'boolean') return { images: override, source: 'override' }

  if (provider) {
    if (isGeminiProvider(provider)) return { images: true, source: 'provider' }
    const metadata = await providerModelMetadata(provider)
    const info = metadata?.get(modelId)
    if (typeof info?.supportsImages === 'boolean') return { images: info.supportsImages, source: 'provider' }
  }

  if (heuristicImageSupport(modelId)) return { images: true, source: 'heuristic' }
  return { images: false, source: 'none' }
}

export interface RoleImageSupport extends ModelImageSupport {
  providerId: string | null
  modelId: string
}

/** Resolve the model a story would use for `role`, then its image support. */
export async function resolveRoleImageSupport(dataDir: string, storyId: string, role: string): Promise<RoleImageSupport> {
  const resolved = await getModel(dataDir, storyId, { role })
  return {
    ...(await imageSupportForResolved(dataDir, resolved)),
    providerId: resolved.providerId,
    modelId: resolved.modelId,
  }
}

export async function imageSupportForResolved(
  dataDir: string,
  resolved: { providerId: string | null; modelId: string },
): Promise<ModelImageSupport> {
  const config = await getGlobalConfig(dataDir)
  const provider = config.providers.find(p => p.id === resolved.providerId)
  return resolveImageSupport(provider, resolved.modelId)
}
