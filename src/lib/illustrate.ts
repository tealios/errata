/**
 * Client state for image generation.
 *
 * - The studio: which subject/kind/mode it's open on. Module-level so the
 *   Workshop entry, a prose passage's Illustrate menu, and the fragment editor
 *   can all open it without prop-drilling.
 * - Draws in flight: drafts live on the server once drawn; these are the
 *   placeholders (and failures) for runs that haven't come back yet.
 * - Automatic runs per passage.
 */

import { useSyncExternalStore } from 'react'
import { useQuery, type QueryClient } from '@tanstack/react-query'
import { api, type DraftBatch, type ImageKind } from '@/lib/api'

export type StudioMode = 'guided' | 'freeform'

export interface StudioTarget {
  storyId: string
  subjectId: string | null
  kind: ImageKind | null
  mode: StudioMode
  /** Bumped on every open so the studio can reset its brief for a new subject. */
  nonce: number
}

export interface DrawRequest {
  subjectId: string | null
  kind: ImageKind
  mode: StudioMode
  guidance?: string
  prompt?: string
  applyStyle: boolean
  referenceIds?: string[]
  count: number
  aspectRatio?: string
}

export interface PendingDraw {
  id: string
  storyId: string
  request: DrawRequest
  status: 'running' | 'error'
  error?: string
}

export interface AutoRun {
  status: 'running' | 'error'
  error?: string
}

interface State {
  studio: StudioTarget | null
  pending: PendingDraw[]
  auto: Record<string, AutoRun>
}

let state: State = { studio: null, pending: [], auto: {} }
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

// ── Studio ─────────────────────────────────────────────

const OPEN_EVENT = 'errata:open-image-studio'

/** Open the studio in the main view, optionally on a subject. */
export function openImageStudio(
  storyId: string,
  opts: { subjectId?: string | null; kind?: ImageKind | null; mode?: StudioMode } = {},
) {
  set({
    studio: {
      storyId,
      subjectId: opts.subjectId ?? null,
      kind: opts.kind ?? null,
      mode: opts.mode ?? 'guided',
      nonce: (state.studio?.nonce ?? 0) + 1,
    },
  })
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(OPEN_EVENT, { detail: { storyId } }))
}

export function closeImageStudio() {
  set({ studio: null })
}

export function updateStudio(patch: Partial<Pick<StudioTarget, 'subjectId' | 'kind' | 'mode'>>) {
  if (state.studio) set({ studio: { ...state.studio, ...patch } })
}

export function onOpenImageStudio(handler: () => void): () => void {
  const listener = () => handler()
  window.addEventListener(OPEN_EVENT, listener)
  return () => window.removeEventListener(OPEN_EVENT, listener)
}

// ── Drafts ─────────────────────────────────────────────

export function draftsKey(storyId: string) {
  return ['image-drafts', storyId] as const
}

export function useImageDrafts(storyId: string) {
  return useQuery({
    queryKey: draftsKey(storyId),
    queryFn: async () => (await api.images.drafts(storyId)).batches,
  })
}

function refreshStory(queryClient: QueryClient, storyId: string) {
  queryClient.invalidateQueries({ queryKey: ['fragments', storyId] })
  queryClient.invalidateQueries({ queryKey: ['fragment', storyId] })
  queryClient.invalidateQueries({ queryKey: ['proseChain', storyId] })
  queryClient.invalidateQueries({ queryKey: ['image-references', storyId] })
}

export async function runDraw(queryClient: QueryClient, storyId: string, request: DrawRequest) {
  const pending: PendingDraw = { id: nextId('draw'), storyId, request, status: 'running' }
  set({ pending: [pending, ...state.pending] })
  try {
    const res = await api.images.generate(storyId, {
      subjectId: request.subjectId,
      kind: request.kind,
      mode: request.mode,
      guidance: request.guidance?.trim() || undefined,
      prompt: request.prompt?.trim() || undefined,
      applyStyle: request.applyStyle,
      referenceIds: request.referenceIds,
      count: request.count,
      aspectRatio: request.aspectRatio,
    })
    // Show the saved batch straight away, then drop the placeholder.
    queryClient.setQueryData<DraftBatch[]>(draftsKey(storyId), (old) => [res.batch, ...(old ?? []).filter((b) => b.id !== res.batch.id)])
    set({ pending: state.pending.filter((p) => p.id !== pending.id) })
  } catch (err) {
    set({
      pending: state.pending.map((p) =>
        p.id === pending.id ? { ...p, status: 'error', error: err instanceof Error ? err.message : String(err) } : p),
    })
  }
}

export function dismissPendingDraw(id: string) {
  set({ pending: state.pending.filter((p) => p.id !== id) })
}

export function retryPendingDraw(queryClient: QueryClient, id: string) {
  const p = state.pending.find((x) => x.id === id)
  if (!p) return
  dismissPendingDraw(id)
  void runDraw(queryClient, p.storyId, p.request)
}

export async function keepDraft(
  queryClient: QueryClient,
  storyId: string,
  batchId: string,
  key: string,
  opts: { attachTo?: string | null; cover?: boolean } = {},
) {
  const res = await api.images.keepDraft(storyId, batchId, key, opts)
  queryClient.setQueryData<DraftBatch[]>(draftsKey(storyId), (old) => (old ?? []).map((b) => (b.id === batchId ? res.batch : b)))
  refreshStory(queryClient, storyId)
  return res
}

export async function discardDraft(queryClient: QueryClient, storyId: string, batchId: string) {
  queryClient.setQueryData<DraftBatch[]>(draftsKey(storyId), (old) => (old ?? []).filter((b) => b.id !== batchId))
  try {
    await api.images.discardDraft(storyId, batchId)
  } finally {
    queryClient.invalidateQueries({ queryKey: draftsKey(storyId) })
  }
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
