import { apiFetch } from './client'
import type { GlobalConfigSafe } from './types'

export interface ConnectionTestResult {
  ok: boolean
  reply?: string
  error?: string
  elapsedMs?: number
  /** The model answered with reasoning only, no reply text. */
  thinkingOnly?: boolean
}

export interface OpenRouterCatalogModel {
  id: string
  name: string
  contextLength?: number
  isFree: boolean
  supportsImages: boolean
  supportsTools: boolean
  /** USD per million prompt tokens. */
  promptPrice?: number
  /** USD per million completion tokens. */
  completionPrice?: number
  created?: number
}

export const config = {
  getProviders: () =>
    apiFetch<GlobalConfigSafe>('/config/providers'),
  addProvider: (data: { name: string; preset?: string; baseURL: string; apiKey: string; defaultModel: string; customHeaders?: Record<string, string>; temperature?: number }) =>
    apiFetch<GlobalConfigSafe>('/config/providers', { method: 'POST', body: JSON.stringify(data) }),
  updateProvider: (providerId: string, data: { name?: string; baseURL?: string; apiKey?: string; defaultModel?: string; enabled?: boolean; customHeaders?: Record<string, string>; temperature?: number }) =>
    apiFetch<GlobalConfigSafe>(`/config/providers/${providerId}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteProvider: (providerId: string) =>
    apiFetch<GlobalConfigSafe>(`/config/providers/${providerId}`, { method: 'DELETE' }),
  duplicateProvider: (providerId: string) =>
    apiFetch<GlobalConfigSafe>(`/config/providers/${providerId}/duplicate`, { method: 'POST' }),
  setDefaultProvider: (providerId: string | null) =>
    apiFetch<{ ok: boolean; defaultProviderId: string | null }>('/config/default-provider', {
      method: 'PATCH',
      body: JSON.stringify({ providerId }),
    }),
  listModels: (providerId: string) =>
    apiFetch<{ models: Array<{ id: string; owned_by?: string; isFree?: boolean; supportsImages?: boolean }>; error?: string }>(`/config/providers/${providerId}/models`),
  /** OpenRouter's public model catalogue (cached server-side). */
  openRouterCatalog: () =>
    apiFetch<{ models: OpenRouterCatalogModel[]; error?: string }>('/config/openrouter/models'),
  testModels: (data: { baseURL: string; apiKey: string; preset?: string; customHeaders?: Record<string, string> }) =>
    apiFetch<{ models: Array<{ id: string; owned_by?: string; isFree?: boolean }>; error?: string }>('/config/test-models', { method: 'POST', body: JSON.stringify(data) }),
  testConnection: (data: { providerId?: string; baseURL?: string; apiKey?: string; model: string; preset?: string; customHeaders?: Record<string, string> }) =>
    apiFetch<ConnectionTestResult>('/config/test-connection', { method: 'POST', body: JSON.stringify(data) }),
  /** Override whether a model accepts images; `null` clears the override. */
  setModelImageSupport: (providerId: string, modelId: string, images: boolean | null) =>
    apiFetch<GlobalConfigSafe>(`/config/providers/${providerId}/model-capabilities`, {
      method: 'PUT',
      body: JSON.stringify({ modelId, images }),
    }),
  startOpenRouterOAuth: () =>
    apiFetch<{ authUrl: string; error?: string }>('/config/openrouter/oauth/start', { method: 'POST' }),
  exchangeOpenRouterOAuth: (data: { code: string; codeVerifier: string; codeChallengeMethod?: 'S256' | 'plain' }) =>
    apiFetch<GlobalConfigSafe>('/config/openrouter/oauth/exchange', { method: 'POST', body: JSON.stringify(data) }),
}
