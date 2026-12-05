import { apiFetch } from './client'
import type { Fragment } from './types'

export type IllustrationMode = 'auto' | 'guided' | 'freeform'

export interface ImageModelInfo {
  id: string
  name: string
  description?: string
  aspectRatios: string[]
  maxPerRequest: number
  supportsReferences: boolean
  created?: number
  /** Output-image price, in the unit OpenRouter bills it. */
  price?: ImagePrice
}

export interface ImagePrice {
  unit: 'image' | 'megapixel' | 'token' | 'request' | (string & {})
  from: number
  to: number
}

export interface ImageGenerationConfig {
  providerId: string | null
  modelId: string | null
  defaultAspectRatio: string
  defaultCount: number
}

export interface ImageGenerationStatus {
  available: boolean
  reason?: 'no-provider' | 'provider-missing' | 'provider-disabled' | 'provider-unsupported' | 'no-model'
  config: ImageGenerationConfig
  provider: { id: string; name: string } | null
  model: ImageModelInfo | null
  eligibleProviders: Array<{ id: string; name: string }>
}

export interface GeneratedImage {
  dataUrl: string
  mediaType: string
}

export interface GenerateIllustrationsResult {
  /** The brief, without the house style. */
  prompt: string
  /** What the image model actually received. */
  sentPrompt: string
  /** Whether the house style was added. */
  styled: boolean
  modelId: string
  images: GeneratedImage[]
  cost?: number
}

export const images = {
  status: () => apiFetch<ImageGenerationStatus>('/config/image-generation'),
  updateConfig: (patch: Partial<ImageGenerationConfig>) =>
    apiFetch<ImageGenerationConfig>('/config/image-generation', { method: 'PUT', body: JSON.stringify(patch) }),
  models: (providerId: string) =>
    apiFetch<{ models: ImageModelInfo[]; error?: string }>(`/config/image-generation/models?providerId=${encodeURIComponent(providerId)}`),
  draftPrompt: (storyId: string, fragmentId: string, guidance?: string) =>
    apiFetch<{ prompt: string }>(`/stories/${storyId}/images/prompt`, {
      method: 'POST',
      body: JSON.stringify({ fragmentId, guidance }),
    }),
  generate: (storyId: string, body: {
    fragmentId: string
    mode: IllustrationMode
    guidance?: string
    prompt?: string
    /** false skips the story's house style for this run. */
    applyStyle?: boolean
    count?: number
    aspectRatio?: string
  }) =>
    apiFetch<GenerateIllustrationsResult>(`/stories/${storyId}/images/generate`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  attach: (storyId: string, body: {
    fragmentId: string
    dataUrl: string
    prompt: string
    mode: IllustrationMode
    modelId?: string
    aspectRatio?: string
    guidance?: string
  }) =>
    apiFetch<{ image: Fragment; passage: Fragment }>(`/stories/${storyId}/images/attach`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  auto: (storyId: string, fragmentId: string) =>
    apiFetch<{ image: Fragment; passage: Fragment; prompt: string; cost?: number }>(`/stories/${storyId}/images/auto`, {
      method: 'POST',
      body: JSON.stringify({ fragmentId }),
    }),
}
