import { readFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { ProseChain } from './schema'
import { getContentRoot } from './branches'
import { writeJsonAtomic } from '../fs-utils'
import { withKeyLock } from '../async-lock'

/** Serializes read-modify-write of a story's prose chain to prevent lost updates. */
function lockKey(storyId: string): string {
  return `prose-chain:${storyId}`
}

const PROSE_CHAIN_FILE = 'prose-chain.json'

async function proseChainPath(dataDir: string, storyId: string): Promise<string> {
  const root = await getContentRoot(dataDir, storyId)
  return join(root, PROSE_CHAIN_FILE)
}

/**
 * Get the prose chain for a story.
 * Returns null if no chain exists yet.
 */
export async function getProseChain(
  dataDir: string,
  storyId: string,
): Promise<ProseChain | null> {
  const path = await proseChainPath(dataDir, storyId)
  if (!existsSync(path)) {
    return null
  }
  const raw = await readFile(path, 'utf-8')
  return JSON.parse(raw) as ProseChain
}

/**
 * Save the prose chain for a story.
 */
export async function saveProseChain(
  dataDir: string,
  storyId: string,
  chain: ProseChain,
): Promise<void> {
  const path = await proseChainPath(dataDir, storyId)
  await writeJsonAtomic(path, chain)
}

/**
 * Initialize a new prose chain with a single entry.
 */
export async function initProseChain(
  dataDir: string,
  storyId: string,
  fragmentId: string,
): Promise<void> {
  const chain: ProseChain = {
    entries: [{
      proseFragments: [fragmentId],
      active: fragmentId,
    }],
  }
  await saveProseChain(dataDir, storyId, chain)
}

/**
 * Add a new prose section to the chain.
 * This creates a new entry at the end of the story.
 */
export async function addProseSection(
  dataDir: string,
  storyId: string,
  fragmentId: string,
): Promise<void> {
  return withKeyLock(lockKey(storyId), async () => {
    const chain = await getProseChain(dataDir, storyId)
    if (!chain) {
      await initProseChain(dataDir, storyId, fragmentId)
      return
    }

    chain.entries.push({
      proseFragments: [fragmentId],
      active: fragmentId,
    })
    await saveProseChain(dataDir, storyId, chain)
  })
}

/**
 * Insert a new section at a specific position in the chain.
 * Splices the entry at the given index, shifting subsequent entries down.
 */
export async function insertProseSection(
  dataDir: string,
  storyId: string,
  fragmentId: string,
  position: number,
): Promise<void> {
  return withKeyLock(lockKey(storyId), async () => {
    const chain = await getProseChain(dataDir, storyId)
    if (!chain) {
      await initProseChain(dataDir, storyId, fragmentId)
      return
    }

    const clampedPosition = Math.max(0, Math.min(position, chain.entries.length))
    chain.entries.splice(clampedPosition, 0, {
      proseFragments: [fragmentId],
      active: fragmentId,
    })
    await saveProseChain(dataDir, storyId, chain)
  })
}

/**
 * Add a variation to an existing prose section.
 * Used when regenerating/refining - creates a new version of that section.
 * The new fragment becomes the active one.
 */
export async function addProseVariation(
  dataDir: string,
  storyId: string,
  sectionIndex: number,
  fragmentId: string,
): Promise<void> {
  return withKeyLock(lockKey(storyId), async () => {
    const chain = await getProseChain(dataDir, storyId)
    if (!chain) {
      throw new Error(`No prose chain found for story ${storyId}`)
    }

    if (sectionIndex < 0 || sectionIndex >= chain.entries.length) {
      throw new Error(`Invalid section index ${sectionIndex}`)
    }

    const entry = chain.entries[sectionIndex]
    entry.proseFragments.push(fragmentId)
    entry.active = fragmentId
    await saveProseChain(dataDir, storyId, chain)
  })
}

/**
 * Switch the active fragment for a prose section.
 * Used to revert to a previous version.
 */
export async function switchActiveProse(
  dataDir: string,
  storyId: string,
  sectionIndex: number,
  fragmentId: string,
): Promise<void> {
  return withKeyLock(lockKey(storyId), async () => {
    const chain = await getProseChain(dataDir, storyId)
    if (!chain) {
      throw new Error(`No prose chain found for story ${storyId}`)
    }

    if (sectionIndex < 0 || sectionIndex >= chain.entries.length) {
      throw new Error(`Invalid section index ${sectionIndex}`)
    }

    const entry = chain.entries[sectionIndex]
    if (!entry.proseFragments.includes(fragmentId)) {
      throw new Error(`Fragment ${fragmentId} is not a variation of section ${sectionIndex}`)
    }

    entry.active = fragmentId
    await saveProseChain(dataDir, storyId, chain)
  })
}

/**
 * Get all active prose fragment IDs in order.
 * This represents the current "timeline" of the story.
 */
export async function getActiveProseIds(
  dataDir: string,
  storyId: string,
): Promise<string[]> {
  const chain = await getProseChain(dataDir, storyId)
  if (!chain) {
    return []
  }

  return chain.entries.map(entry => entry.active)
}

/**
 * Remove a section from the prose chain by index.
 * Returns the fragment IDs that were in that section.
 */
export async function removeProseSection(
  dataDir: string,
  storyId: string,
  sectionIndex: number,
): Promise<string[]> {
  return withKeyLock(lockKey(storyId), async () => {
    const chain = await getProseChain(dataDir, storyId)
    if (!chain) {
      throw new Error(`No prose chain found for story ${storyId}`)
    }

    if (sectionIndex < 0 || sectionIndex >= chain.entries.length) {
      throw new Error(`Invalid section index ${sectionIndex}`)
    }

    const removed = chain.entries.splice(sectionIndex, 1)[0]
    await saveProseChain(dataDir, storyId, chain)
    return removed.proseFragments
  })
}

/**
 * Reorder sections in the prose chain.
 * Takes an array of indices representing the new order
 * (e.g. [2, 0, 1] means old index 2 becomes first).
 */
export async function reorderProseSections(
  dataDir: string,
  storyId: string,
  newOrder: number[],
): Promise<void> {
  return withKeyLock(lockKey(storyId), async () => {
    const chain = await getProseChain(dataDir, storyId)
    if (!chain) {
      throw new Error(`No prose chain found for story ${storyId}`)
    }

    const len = chain.entries.length
    if (newOrder.length !== len) {
      throw new Error(`Order array length ${newOrder.length} does not match chain length ${len}`)
    }

    // Validate all indices are present exactly once
    const sorted = [...newOrder].sort((a, b) => a - b)
    for (let i = 0; i < len; i++) {
      if (sorted[i] !== i) {
        throw new Error(`Invalid order array: must contain each index 0..${len - 1} exactly once`)
      }
    }

    const oldEntries = chain.entries
    chain.entries = newOrder.map(i => oldEntries[i])
    await saveProseChain(dataDir, storyId, chain)
  })
}

/**
 * Find the section index for a given fragment ID.
 * Returns -1 if not found.
 */
export async function findSectionIndex(
  dataDir: string,
  storyId: string,
  fragmentId: string,
): Promise<number> {
  const chain = await getProseChain(dataDir, storyId)
  if (!chain) {
    return -1
  }

  return chain.entries.findIndex(entry => 
    entry.proseFragments.includes(fragmentId)
  )
}

/**
 * Where a passage sat before its section was removed — stamped onto each
 * archived fragment's `meta.removedFrom` so restoring it can put it back.
 */
export interface RemovedFromChain {
  /** Every variant that was in the removed section. */
  siblings: string[]
  /** The variant that was showing. */
  active: string
  /** Active fragment of the section before it (null when it was the first). */
  after: string | null
}

/**
 * Remove a section, returning its fragment ids plus where it sat.
 */
export async function removeProseSectionWithContext(
  dataDir: string,
  storyId: string,
  sectionIndex: number,
): Promise<RemovedFromChain> {
  return withKeyLock(lockKey(storyId), async () => {
    const chain = await getProseChain(dataDir, storyId)
    if (!chain) throw new Error(`No prose chain found for story ${storyId}`)
    if (sectionIndex < 0 || sectionIndex >= chain.entries.length) {
      throw new Error(`Invalid section index ${sectionIndex}`)
    }
    const after = sectionIndex > 0 ? chain.entries[sectionIndex - 1].active : null
    const removed = chain.entries.splice(sectionIndex, 1)[0]
    await saveProseChain(dataDir, storyId, chain)
    return { siblings: [...removed.proseFragments], active: removed.active, after }
  })
}

export type ChainRestorePlacement = 'in-chain' | 'variant' | 'original' | 'end'

/**
 * Put a restored prose fragment back into the chain.
 * - Already in a section → nothing to do.
 * - A sibling from the same removed section is already back → rejoin it as a variant.
 * - Otherwise → new section right after the passage it used to follow
 *   (start of the story when it was first; end when that anchor is gone or unknown).
 */
export async function restoreProseToChain(
  dataDir: string,
  storyId: string,
  fragmentId: string,
  removedFrom: RemovedFromChain | null,
): Promise<ChainRestorePlacement> {
  return withKeyLock(lockKey(storyId), async () => {
    const chain = await getProseChain(dataDir, storyId)
    if (!chain) {
      await saveProseChain(dataDir, storyId, { entries: [{ proseFragments: [fragmentId], active: fragmentId }] })
      return 'end'
    }
    if (chain.entries.some(e => e.proseFragments.includes(fragmentId))) return 'in-chain'

    if (removedFrom) {
      const siblingSection = chain.entries.find(e =>
        e.proseFragments.some(id => removedFrom.siblings.includes(id)),
      )
      if (siblingSection) {
        siblingSection.proseFragments.push(fragmentId)
        if (removedFrom.active === fragmentId) siblingSection.active = fragmentId
        await saveProseChain(dataDir, storyId, chain)
        return 'variant'
      }
      const anchorIndex = removedFrom.after === null
        ? -1
        : chain.entries.findIndex(e => e.proseFragments.includes(removedFrom.after!))
      if (removedFrom.after === null || anchorIndex >= 0) {
        chain.entries.splice(anchorIndex + 1, 0, { proseFragments: [fragmentId], active: fragmentId })
        await saveProseChain(dataDir, storyId, chain)
        return 'original'
      }
    }

    chain.entries.push({ proseFragments: [fragmentId], active: fragmentId })
    await saveProseChain(dataDir, storyId, chain)
    return 'end'
  })
}

/** Read `meta.removedFrom` defensively. */
export function readRemovedFrom(meta: Record<string, unknown> | undefined): RemovedFromChain | null {
  const r = meta?.removedFrom as Partial<RemovedFromChain> | undefined
  if (!r || !Array.isArray(r.siblings) || typeof r.active !== 'string') return null
  return {
    siblings: r.siblings.filter((s): s is string => typeof s === 'string'),
    active: r.active,
    after: typeof r.after === 'string' ? r.after : null,
  }
}
