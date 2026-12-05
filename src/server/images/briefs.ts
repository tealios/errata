import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { writeJsonAtomic } from '../fs-utils'
import { withKeyLock } from '../async-lock'

/**
 * The librarian's last Guided brief per (subject, kind, direction). Drawing
 * again with nothing changed reuses it instead of paying for — and getting —
 * a different brief. Kept apart from drafts so discarding images doesn't
 * lose the brief.
 */
interface BriefEntry {
  prompt: string
  createdAt: string
}

const MAX_ENTRIES = 200

function briefsPath(dataDir: string, storyId: string) {
  return join(dataDir, 'stories', storyId, 'image-briefs.json')
}

export function briefKey(subjectId: string | null, kind: string, guidance: string | undefined) {
  return JSON.stringify([subjectId, kind, (guidance ?? '').trim()])
}

async function readAll(dataDir: string, storyId: string): Promise<Record<string, BriefEntry>> {
  try {
    const parsed = JSON.parse(await readFile(briefsPath(dataDir, storyId), 'utf8'))
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

/** The saved brief, unless the subject was edited after it was written. */
export async function getCachedBrief(
  dataDir: string,
  storyId: string,
  key: string,
  subjectUpdatedAt: string | null,
): Promise<string | null> {
  const entry = (await readAll(dataDir, storyId))[key]
  if (!entry?.prompt) return null
  if (subjectUpdatedAt && subjectUpdatedAt > entry.createdAt) return null
  return entry.prompt
}

export async function saveBrief(dataDir: string, storyId: string, key: string, prompt: string): Promise<void> {
  await withKeyLock(`image-briefs:${storyId}`, async () => {
    const all = await readAll(dataDir, storyId)
    delete all[key]
    all[key] = { prompt, createdAt: new Date().toISOString() }
    const keys = Object.keys(all)
    for (const k of keys.slice(0, Math.max(0, keys.length - MAX_ENTRIES))) delete all[k]
    await writeJsonAtomic(briefsPath(dataDir, storyId), all)
  })
}
