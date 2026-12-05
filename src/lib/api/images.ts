import { apiFetch } from './client'
import type { Fragment, StoryMeta } from './types'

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
  /** Most reference images one request may carry; 0 = none. */
  maxReferences: number
}

export interface ReferenceImage {
  id: string
  name: string
  url: string
}

export interface ReferenceSource {
  fragmentId: string
  name: string
  type: string
  images: ReferenceImage[]
}

export interface ReferenceCatalog {
  /** The story's own references, in saved order. */
  story: ReferenceImage[]
  /** Image ids to pre-select for the passage: portraits of characters in it. */
  suggested: string[]
  /** Fragments with usable images, characters first. */
  sources: ReferenceSource[]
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

export type ImageKind = 'scene' | 'portrait' | 'sheet' | 'location' | 'object' | 'free'

export interface DraftImage {
  key: string
  file: string
  mediaType: string
  /** Image fragment id, once kept. */
  keptAs?: string
  /** Fragment it was linked to when kept; absent = Media only. */
  attachedTo?: string
}

export interface DraftBatch {
  id: string
  createdAt: string
  subjectId: string | null
  kind: ImageKind
  mode: 'guided' | 'freeform'
  /** The brief, without the house style. */
  prompt: string
  /** What the model received. */
  sentPrompt: string
  styled: boolean
  applyStyle: boolean
  guidance?: string
  modelId: string
  aspectRatio?: string
  count: number
  referenceIds: string[]
  cost?: number
  images: DraftImage[]
}

export interface GenerateIllustrationsResult {
  batch: DraftBatch
  prompt: string
  sentPrompt: string
  styled: boolean
  referenceIds: string[]
  modelId: string
}

/** Where a draft image is served; plain URL so <img> can cache it. */
export function draftImageUrl(storyId: string, batchId: string, key: string): string {
  return `/api/stories/${encodeURIComponent(storyId)}/images/drafts/${encodeURIComponent(batchId)}/${encodeURIComponent(key)}`
}

export const images = {
  status: () => apiFetch<ImageGenerationStatus>('/config/image-generation'),
  updateConfig: (patch: Partial<ImageGenerationConfig>) =>
    apiFetch<ImageGenerationConfig>('/config/image-generation', { method: 'PUT', body: JSON.stringify(patch) }),
  models: (providerId: string) =>
    apiFetch<{ models: ImageModelInfo[]; error?: string }>(`/config/image-generation/models?providerId=${encodeURIComponent(providerId)}`),
  references: (storyId: string, fragmentId?: string) =>
    apiFetch<ReferenceCatalog>(`/stories/${storyId}/images/references${fragmentId ? `?fragmentId=${encodeURIComponent(fragmentId)}` : ''}`),
  uploadReference: (storyId: string, body: { dataUrl: string; name?: string }) =>
    apiFetch<{ image: Fragment; settings: StoryMeta['settings'] }>(`/stories/${storyId}/images/references`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  draftPrompt: (storyId: string, body: { subjectId: string | null; kind?: ImageKind; guidance?: string }) =>
    apiFetch<{ prompt: string }>(`/stories/${storyId}/images/prompt`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  generate: (storyId: string, body: {
    subjectId: string | null
    kind?: ImageKind
    mode: 'guided' | 'freeform'
    guidance?: string
    prompt?: string
    /** false skips the story's house style for this run. */
    applyStyle?: boolean
    /** Image fragment ids. Omit for the passage's defaults; [] for none. */
    referenceIds?: string[]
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
    referenceIds?: string[]
  }) =>
    apiFetch<{ image: Fragment; passage: Fragment }>(`/stories/${storyId}/images/attach`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  drafts: (storyId: string) =>
    apiFetch<{ batches: DraftBatch[] }>(`/stories/${storyId}/images/drafts`),
  keepDraft: (storyId: string, batchId: string, key: string, body: { attachTo?: string | null; cover?: boolean } = {}) =>
    apiFetch<{ image: Fragment; target: Fragment | null; batch: DraftBatch }>(
      `/stories/${storyId}/images/drafts/${encodeURIComponent(batchId)}/${encodeURIComponent(key)}/keep`,
      { method: 'POST', body: JSON.stringify(body) },
    ),
  discardDraft: (storyId: string, batchId: string) =>
    apiFetch<{ ok: true }>(`/stories/${storyId}/images/drafts/${encodeURIComponent(batchId)}`, { method: 'DELETE' }),
  auto: (storyId: string, fragmentId: string) =>
    apiFetch<{ image: Fragment; passage: Fragment; prompt: string; cost?: number }>(`/stories/${storyId}/images/auto`, {
      method: 'POST',
      body: JSON.stringify({ fragmentId }),
    }),
}
