/**
 * OpenRouter's public model catalogue (no key needed). Used to autocomplete
 * model IDs when configuring an OpenRouter provider.
 */

export const OPENROUTER_MODELS_URL = 'https://openrouter.ai/api/v1/models'
const CACHE_TTL_MS = 60 * 60 * 1000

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

interface RawCatalogModel {
  id?: string
  name?: string
  created?: number
  context_length?: number
  architecture?: { input_modalities?: string[]; output_modalities?: string[]; modality?: string }
  pricing?: { prompt?: string; completion?: string }
  supported_parameters?: string[]
}

let cache: { at: number; models: OpenRouterCatalogModel[] } | null = null

/** Test hook. */
export function clearOpenRouterCatalogCache(): void {
  cache = null
}

function perMillion(raw: string | undefined): number | undefined {
  if (raw == null) return undefined
  const n = Number(raw)
  if (!Number.isFinite(n) || n < 0) return undefined
  return Math.round(n * 1_000_000 * 1000) / 1000
}

export function normalizeCatalog(raw: RawCatalogModel[]): OpenRouterCatalogModel[] {
  const models: OpenRouterCatalogModel[] = []
  for (const m of raw) {
    if (!m.id) continue
    const outputs = m.architecture?.output_modalities
    if (Array.isArray(outputs) && !outputs.includes('text')) continue
    const inputs = m.architecture?.input_modalities
      ?? (m.architecture?.modality?.split('->')[0]?.split('+') ?? [])
    const promptPrice = perMillion(m.pricing?.prompt)
    const completionPrice = perMillion(m.pricing?.completion)
    models.push({
      id: m.id,
      name: m.name?.trim() || m.id,
      ...(typeof m.context_length === 'number' ? { contextLength: m.context_length } : {}),
      isFree: m.id.endsWith(':free') || m.id === 'openrouter/free' || (promptPrice === 0 && completionPrice === 0),
      supportsImages: inputs.includes('image'),
      supportsTools: m.supported_parameters?.includes('tools') ?? false,
      ...(promptPrice !== undefined ? { promptPrice } : {}),
      ...(completionPrice !== undefined ? { completionPrice } : {}),
      ...(typeof m.created === 'number' ? { created: m.created } : {}),
    })
  }
  // Newest first: the empty-query suggestions should be current models.
  return models.sort((a, b) => (b.created ?? 0) - (a.created ?? 0) || a.id.localeCompare(b.id))
}

export async function fetchOpenRouterCatalog(): Promise<OpenRouterCatalogModel[]> {
  if (cache && Date.now() - cache.at < CACHE_TTL_MS) return cache.models
  const res = await fetch(OPENROUTER_MODELS_URL, { headers: { Accept: 'application/json' } })
  if (!res.ok) throw new Error(`OpenRouter model list failed: ${res.status}`)
  const json = await res.json() as { data?: RawCatalogModel[] }
  const models = normalizeCatalog(json.data ?? [])
  cache = { at: Date.now(), models }
  return models
}
