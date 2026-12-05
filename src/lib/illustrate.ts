/**
 * Client state for illustrating prose: which passage the illustration sheet is
 * open on, Automatic runs in flight per passage, and each passage's proof
 * sheet (drafts generated this session that haven't been kept).
 *
 * Module-level so the sheet (mounted once beside the prose chain) and every
 * ProseBlock share it without prop-drilling through the virtualized list.
 * Drafts live only in memory: closing the tab throws unkept ones away.
 */

import { useSyncExternalStore } from 'react'
import { useQuery, type QueryClient } from '@tanstack/react-query'
import { api, type GeneratedImage, type IllustrationMode } from '@/lib/api'

export type SheetMode = Exclude<IllustrationMode, 'auto'>

export interface ProofImage extends GeneratedImage {
  key: string
  /** Fragment id once kept on the passage. */
  keptAs?: string
  keeping?: boolean
}

export interface ProofBatch {
  id: string
  mode: SheetMode
  /** The brief, without the house style. */
  prompt: string
  /** What the model received; kept with the image. */
  sentPrompt?: string
  applyStyle: boolean
  styled?: boolean
  /** Requested reference ids; after the run, the ones actually sent. */
  referenceIds?: string[]
  guidance?: string
  aspectRatio?: string
  modelId?: string
  count: number
  status: 'running' | 'done' | 'error'
  error?: string
  images: ProofImage[]
}

export interface AutoRun {
  status: 'running' | 'error'
  error?: string
}

interface State {
  sheet: { storyId: string; fragmentId: string; mode: SheetMode } | null
  auto: Record<string, AutoRun>
  proofs: Record<string, ProofBatch[]>
}

let state: State = { sheet: null, auto: {}, proofs: {} }
const listeners = new Set<() => void>()

function set(next: Partial<State>) {
  state = { ...state, ...next }
  for (const l of listeners) l()
}

function subscribe(l: () => void) {
  listeners.add(l)
  return () => listeners.delete(l)
}

export function useIllustrateState<T>(select: (s: State) => T): T {
  return useSyncExternalStore(subscribe, () => select(state), () => select(state))
}

let seq = 0
const nextId = (p: string) => `${p}-${Date.now().toString(36)}-${(seq++).toString(36)}`

// ── Status ─────────────────────────────────────────────

export function useImageGenerationStatus() {
  return useQuery({
    queryKey: ['image-generation-status'],
    queryFn: () => api.images.status(),
    staleTime: 60_000,
  })
}

// ── Sheet ──────────────────────────────────────────────

export function openIllustrationSheet(storyId: string, fragmentId: string, mode: SheetMode) {
  set({ sheet: { storyId, fragmentId, mode } })
}

export function closeIllustrationSheet() {
  set({ sheet: null })
}

export function setSheetMode(mode: SheetMode) {
  if (state.sheet) set({ sheet: { ...state.sheet, mode } })
}

// ── Invalidation ───────────────────────────────────────

function refreshStory(queryClient: QueryClient, storyId: string) {
  queryClient.invalidateQueries({ queryKey: ['fragments', storyId] })
  queryClient.invalidateQueries({ queryKey: ['proseChain', storyId] })
}

// ── Automatic ──────────────────────────────────────────

export async function runAutoIllustration(queryClient: QueryClient, storyId: string, fragmentId: string) {
  if (state.auto[fragmentId]?.status === 'running') return
  set({ auto: { ...state.auto, [fragmentId]: { status: 'running' } } })
  try {
    await api.images.auto(storyId, fragmentId)
    const { [fragmentId]: _done, ...rest } = state.auto
    set({ auto: rest })
    refreshStory(queryClient, storyId)
  } catch (err) {
    set({ auto: { ...state.auto, [fragmentId]: { status: 'error', error: err instanceof Error ? err.message : String(err) } } })
  }
}

export function dismissAutoIllustration(fragmentId: string) {
  const { [fragmentId]: _gone, ...rest } = state.auto
  set({ auto: rest })
}

// ── Proof sheet ────────────────────────────────────────

function updateBatch(fragmentId: string, batchId: string, patch: (b: ProofBatch) => ProofBatch) {
  const list = state.proofs[fragmentId] ?? []
  set({ proofs: { ...state.proofs, [fragmentId]: list.map((b) => (b.id === batchId ? patch(b) : b)) } })
}

export async function runProofBatch(
  storyId: string,
  fragmentId: string,
  req: { mode: SheetMode; guidance?: string; prompt?: string; count: number; aspectRatio?: string; applyStyle?: boolean; referenceIds?: string[] },
) {
  const batch: ProofBatch = {
    id: nextId('batch'),
    mode: req.mode,
    prompt: req.prompt ?? '',
    applyStyle: req.applyStyle !== false,
    referenceIds: req.referenceIds,
    guidance: req.guidance,
    aspectRatio: req.aspectRatio,
    count: req.count,
    status: 'running',
    images: [],
  }
  // Newest proofs on top.
  set({ proofs: { ...state.proofs, [fragmentId]: [batch, ...(state.proofs[fragmentId] ?? [])] } })
  try {
    const res = await api.images.generate(storyId, {
      fragmentId,
      mode: req.mode,
      guidance: req.guidance?.trim() || undefined,
      prompt: req.prompt?.trim() || undefined,
      applyStyle: req.applyStyle !== false,
      referenceIds: req.referenceIds,
      count: req.count,
      aspectRatio: req.aspectRatio,
    })
    updateBatch(fragmentId, batch.id, (b) => ({
      ...b,
      status: 'done',
      prompt: res.prompt,
      sentPrompt: res.sentPrompt,
      styled: res.styled,
      referenceIds: res.referenceIds,
      modelId: res.modelId,
      images: res.images.map((img) => ({ ...img, key: nextId('img') })),
    }))
  } catch (err) {
    updateBatch(fragmentId, batch.id, (b) => ({
      ...b,
      status: 'error',
      error: err instanceof Error ? err.message : String(err),
    }))
  }
}

export function discardProofBatch(fragmentId: string, batchId: string) {
  const list = state.proofs[fragmentId] ?? []
  set({ proofs: { ...state.proofs, [fragmentId]: list.filter((b) => b.id !== batchId) } })
}

export async function keepProof(
  queryClient: QueryClient,
  storyId: string,
  fragmentId: string,
  batch: ProofBatch,
  imageKey: string,
) {
  const image = batch.images.find((i) => i.key === imageKey)
  if (!image || image.keptAs || image.keeping) return
  const mark = (patch: Partial<ProofImage>) =>
    updateBatch(fragmentId, batch.id, (b) => ({
      ...b,
      images: b.images.map((i) => (i.key === imageKey ? { ...i, ...patch } : i)),
    }))
  mark({ keeping: true })
  try {
    const res = await api.images.attach(storyId, {
      fragmentId,
      dataUrl: image.dataUrl,
      prompt: batch.sentPrompt || batch.prompt,
      mode: batch.mode,
      modelId: batch.modelId,
      aspectRatio: batch.aspectRatio,
      guidance: batch.guidance,
      referenceIds: batch.referenceIds,
    })
    mark({ keeping: false, keptAs: res.image.id })
    refreshStory(queryClient, storyId)
  } catch (err) {
    mark({ keeping: false })
    throw err
  }
}
