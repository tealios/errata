import { apiFetch } from './client'

export interface UploadedAttachment {
  id: string
  mediaType: string
  size: number
}

export interface ModelImageCapability {
  images: boolean
  source: 'override' | 'provider' | 'heuristic' | 'none'
  providerId: string | null
  modelId: string
}

export const attachments = {
  upload: (storyId: string, dataUrl: string) =>
    apiFetch<UploadedAttachment>(`/stories/${storyId}/attachments`, {
      method: 'POST',
      body: JSON.stringify({ dataUrl }),
    }),
  /** URL the browser can load the image from. */
  url: (storyId: string, attachmentId: string) =>
    `/api/stories/${encodeURIComponent(storyId)}/attachments/${encodeURIComponent(attachmentId)}`,
  /** The model a story uses for an agent role, and whether it accepts images. */
  capabilities: (storyId: string, role: string) =>
    apiFetch<ModelImageCapability>(`/stories/${storyId}/model-capabilities?role=${encodeURIComponent(role)}`),
}
