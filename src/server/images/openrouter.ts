/**
 * OpenRouter Images API client (`POST /api/v1/images`, `GET /api/v1/images/models`).
 *
 * Image models don't share one parameter surface: each lists its own
 * `supported_parameters` (aspect ratios, max `n`, …). We read the catalog once
 * an hour and shape every request to what the chosen model accepts, so the
 * panel never offers a frame or count the model would reject.
 */

import type { ProviderConfig } from '../config/schema'

const CACHE_TTL_MS = 60 * 60 * 1000
const REQUEST_TIMEOUT_MS = 180_000

export interface ImageModelInfo {
  id: string
  name: string
  description?: string
  /** Aspect ratios the model accepts, minus `auto`. Empty = model picks. */
  aspectRatios: string[]
  /** Largest `n` one request may ask for. */
  maxPerRequest: number
  /** Accepts reference images (`input_references`). */
  supportsReferences: boolean
  /** Most reference images one request may carry; 0 = none. */
  maxReferences: number
  created?: number
  /** What one output image costs, in the unit OpenRouter bills it. */
  price?: ImagePrice
}

/**
 * Output-image price, cheapest to dearest across the model's endpoints and
 * variants (resolution, quality). `token` is per image-output token, and
 * `megapixel` per output megapixel.
 */
export interface ImagePrice {
  unit: 'image' | 'megapixel' | 'token' | 'request' | string
  from: number
  to: number
}

interface RawPricing {
  billable?: string
  unit?: string
  cost_usd?: number
}

/** Reduce an endpoint list's pricing to one output-image price range. */
export function summarizePricing(endpoints: Array<{ pricing?: RawPricing[] }>): ImagePrice | undefined {
  const out = endpoints
    .flatMap((e) => e.pricing ?? [])
    .filter((p): p is Required<Pick<RawPricing, 'unit' | 'cost_usd'>> & RawPricing =>
      p.billable === 'output_image' && typeof p.unit === 'string' && typeof p.cost_usd === 'number' && p.cost_usd >= 0)
  if (out.length === 0) return undefined
  // Mixed units would make a range meaningless; keep the first unit seen.
  const unit = out[0].unit
  const costs = out.filter((p) => p.unit === unit).map((p) => p.cost_usd)
  return { unit, from: Math.min(...costs), to: Math.max(...costs) }
}

const PRICE_CONCURRENCY = 12
const PRICE_TIMEOUT_MS = 10_000

async function fetchPrice(provider: ProviderConfig, modelId: string): Promise<ImagePrice | undefined> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), PRICE_TIMEOUT_MS)
  try {
    const res = await fetch(`${apiBase(provider)}/images/models/${modelId}/endpoints`, {
      headers: headers(provider),
      signal: controller.signal,
    })
    if (!res.ok) return undefined
    const json = await res.json() as { endpoints?: Array<{ pricing?: RawPricing[] }> }
    return summarizePricing(json.endpoints ?? [])
  } catch {
    return undefined
  } finally {
    clearTimeout(timer)
  }
}

/** Pricing lives on each model's endpoints listing; fetch them a few at a time. */
async function attachPrices(provider: ProviderConfig, models: ImageModelInfo[]): Promise<void> {
  let next = 0
  const worker = async () => {
    while (next < models.length) {
      const model = models[next++]
      const price = await fetchPrice(provider, model.id)
      if (price) model.price = price
    }
  }
  await Promise.all(Array.from({ length: Math.min(PRICE_CONCURRENCY, models.length) }, worker))
}

export interface GeneratedImage {
  dataUrl: string
  mediaType: string
}

export interface GenerateImagesResult {
  images: GeneratedImage[]
  /** USD, summed across requests when OpenRouter reports it. */
  cost?: number
}

interface RawParam {
  type?: string
  values?: unknown[]
  min?: number
  max?: number
}

interface RawImageModel {
  id?: string
  name?: string
  description?: string
  created?: number
  supported_parameters?: Record<string, RawParam>
}

const catalogCache = new Map<string, { at: number; models: ImageModelInfo[] }>()

/** Test hook. */
export function clearImageModelCache(): void {
  catalogCache.clear()
}

export function isOpenRouterProvider(provider: Pick<ProviderConfig, 'preset' | 'baseURL'>): boolean {
  return provider.preset === 'openrouter' || /(^|\/\/)([^/]*\.)?openrouter\.ai(\/|$)/i.test(provider.baseURL)
}

function apiBase(provider: Pick<ProviderConfig, 'baseURL'>): string {
  return provider.baseURL.replace(/\/+$/, '')
}

function headers(provider: Pick<ProviderConfig, 'apiKey' | 'customHeaders'>): Record<string, string> {
  return {
    ...(provider.customHeaders ?? {}),
    Authorization: `Bearer ${provider.apiKey}`,
    'Content-Type': 'application/json',
    Accept: 'application/json',
    'X-Title': 'Errata',
  }
}

export function normalizeImageModels(raw: RawImageModel[]): ImageModelInfo[] {
  const models: ImageModelInfo[] = []
  for (const m of raw) {
    if (!m.id) continue
    const params = m.supported_parameters ?? {}
    const aspect = params.aspect_ratio
    const aspectRatios = Array.isArray(aspect?.values)
      ? aspect.values.filter((v): v is string => typeof v === 'string' && v !== 'auto')
      : []
    const n = params.n
    const maxPerRequest = n && typeof n.max === 'number' && n.max >= 1 ? Math.floor(n.max) : 1
    const refs = params.input_references
    models.push({
      id: m.id,
      name: m.name?.trim() || m.id,
      ...(m.description ? { description: m.description } : {}),
      aspectRatios,
      maxPerRequest,
      // A model whose references are mandatory (min ≥ 1) is an editor, not a generator.
      supportsReferences: !!refs && !(typeof refs.min === 'number' && refs.min >= 1),
      maxReferences: refs && typeof refs.max === 'number' && refs.max > 0 ? Math.min(16, Math.floor(refs.max)) : 0,
      ...(typeof m.created === 'number' ? { created: m.created } : {}),
    })
  }
  return models.sort((a, b) => (b.created ?? 0) - (a.created ?? 0) || a.id.localeCompare(b.id))
}

/** Image models that can generate from text alone (edit-only models are dropped). */
export async function listImageModels(provider: ProviderConfig): Promise<ImageModelInfo[]> {
  const key = apiBase(provider)
  const hit = catalogCache.get(key)
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.models

  const res = await fetch(`${key}/images/models`, { headers: headers(provider) })
  if (!res.ok) throw new Error(`Image model list failed (${res.status})`)
  const json = await res.json() as { data?: RawImageModel[] }
  const textToImage = (json.data ?? []).filter((m) => {
    const refs = m.supported_parameters?.input_references
    return !(refs && typeof refs.min === 'number' && refs.min >= 1)
  })
  const models = normalizeImageModels(textToImage)
  await attachPrices(provider, models)
  catalogCache.set(key, { at: Date.now(), models })
  return models
}

export async function getImageModelInfo(provider: ProviderConfig, modelId: string): Promise<ImageModelInfo | null> {
  try {
    return (await listImageModels(provider)).find((m) => m.id === modelId) ?? null
  } catch {
    return null
  }
}

/** Split `count` into request sizes the model accepts: 5 @ max 2 → [2, 2, 1]. */
export function splitCount(count: number, maxPerRequest: number): number[] {
  const max = Math.max(1, maxPerRequest)
  const batches: number[] = []
  let left = Math.max(1, count)
  while (left > 0) {
    const n = Math.min(max, left)
    batches.push(n)
    left -= n
  }
  return batches
}

function errorMessage(status: number, body: string): string {
  try {
    const parsed = JSON.parse(body) as { error?: { message?: string } | string; message?: string }
    const msg = typeof parsed.error === 'string' ? parsed.error : parsed.error?.message ?? parsed.message
    if (msg) return `${msg} (${status})`
  } catch {
    // fall through
  }
  if (status === 402) return 'Out of OpenRouter credits for this image (402)'
  return `Image generation failed (${status})`
}

async function toDataUrl(entry: { b64_json?: string; url?: string; media_type?: string }): Promise<GeneratedImage | null> {
  if (entry.b64_json) {
    const mediaType = entry.media_type || 'image/png'
    return { dataUrl: `data:${mediaType};base64,${entry.b64_json}`, mediaType }
  }
  if (entry.url) {
    if (entry.url.startsWith('data:')) {
      const mediaType = /^data:([^;,]+)/.exec(entry.url)?.[1] ?? 'image/png'
      return { dataUrl: entry.url, mediaType }
    }
    // Signed URLs expire in a day — pull the bytes now so the fragment keeps them.
    const res = await fetch(entry.url)
    if (!res.ok) return null
    const mediaType = entry.media_type || res.headers.get('content-type') || 'image/png'
    const bytes = Buffer.from(await res.arrayBuffer())
    return { dataUrl: `data:${mediaType};base64,${bytes.toString('base64')}`, mediaType }
  }
  return null
}

/** AbortSignal.any is Node 20+; the Android build runs Node 18. */
function withTimeout(signal: AbortSignal | undefined, ms: number): AbortSignal {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(new Error('Image generation timed out')), ms)
  ;(timer as { unref?: () => void }).unref?.()
  if (signal) {
    if (signal.aborted) ctrl.abort(signal.reason)
    else signal.addEventListener('abort', () => ctrl.abort(signal.reason), { once: true })
  }
  return ctrl.signal
}

export interface GenerateImagesOptions {
  provider: ProviderConfig
  modelId: string
  prompt: string
  count: number
  aspectRatio?: string | null
  /** Reference image URLs (http(s) or data:image/…), in priority order. */
  references?: string[]
  signal?: AbortSignal
}

export async function generateImages(opts: GenerateImagesOptions): Promise<GenerateImagesResult> {
  const info = await getImageModelInfo(opts.provider, opts.modelId)
  const maxPerRequest = info?.maxPerRequest ?? 1
  // Only send a ratio the model lists; otherwise let it choose.
  const aspectRatio = opts.aspectRatio && (!info || info.aspectRatios.includes(opts.aspectRatio))
    ? opts.aspectRatio
    : undefined

  // References only go to models that take them, and never more than they take.
  const references = info && info.maxReferences > 0 ? (opts.references ?? []).slice(0, info.maxReferences) : []

  const runOne = async (n: number): Promise<GenerateImagesResult> => {
    const signal = withTimeout(opts.signal, REQUEST_TIMEOUT_MS)
    const res = await fetch(`${apiBase(opts.provider)}/images`, {
      method: 'POST',
      headers: headers(opts.provider),
      signal,
      body: JSON.stringify({
        model: opts.modelId,
        prompt: opts.prompt,
        ...(n > 1 ? { n } : {}),
        ...(aspectRatio ? { aspect_ratio: aspectRatio } : {}),
        ...(references.length > 0
          ? { input_references: references.map((url) => ({ type: 'image_url', image_url: { url } })) }
          : {}),
        response_format: 'b64_json',
      }),
    })
    const text = await res.text()
    if (!res.ok) throw new Error(errorMessage(res.status, text))
    const json = JSON.parse(text) as {
      data?: Array<{ b64_json?: string; url?: string; media_type?: string }>
      usage?: { cost?: number }
    }
    const images = (await Promise.all((json.data ?? []).map(toDataUrl))).filter((x): x is GeneratedImage => !!x)
    return { images, ...(typeof json.usage?.cost === 'number' ? { cost: json.usage.cost } : {}) }
  }

  const settled = await Promise.allSettled(splitCount(opts.count, maxPerRequest).map(runOne))
  const images: GeneratedImage[] = []
  let cost: number | undefined
  let firstError: unknown
  for (const r of settled) {
    if (r.status === 'fulfilled') {
      images.push(...r.value.images)
      if (r.value.cost !== undefined) cost = (cost ?? 0) + r.value.cost
    } else {
      firstError ??= r.reason
    }
  }
  // Partial success is still success: show what came back.
  if (images.length === 0) {
    throw firstError instanceof Error ? firstError : new Error('The model returned no images')
  }
  return { images, ...(cost !== undefined ? { cost } : {}) }
}
