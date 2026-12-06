import { z } from 'zod/v4'

export const STORY_SETUP_CHECKLIST_KEYS = [
  'starting-point',
  'premise',
  'characters',
  'goal',
  'setting',
  'voice',
  'opening',
] as const

export const StorySetupChecklistKeySchema = z.enum(STORY_SETUP_CHECKLIST_KEYS)

/** Longest checklist note kept; longer notes are trimmed, not rejected. */
export const STORY_SETUP_NOTE_MAX = 160

export const StorySetupChecklistItemSchema = z.object({
  key: StorySetupChecklistKeySchema,
  status: z.enum(['missing', 'partial', 'covered']),
  note: z.string().describe('A few words on what is known. Keep it short.'),
})

/** Matches the app-wide fragment description limit (see fragments/schema.ts). */
export const STORY_SETUP_DESCRIPTION_MAX = 250
export const STORY_SETUP_NAME_MAX = 100
export const STORY_SETUP_STORY_DESCRIPTION_MAX = 500

/** Upper bound on fragments one setup conversation manages. Generous on purpose:
 *  the snapshot is the complete set, so a tight cap bricks the tool once reached. */
export const STORY_SETUP_FRAGMENT_MAX = 100

// The tool schema is deliberately forgiving: a model that writes a long note,
// an over-long description or a key with capitals should still get its work
// saved. `normalizeStorySetupSnapshot` trims everything to the real limits.
export const StorySetupDraftFragmentSchema = z.object({
  key: z.string().min(1).max(80).describe('Short stable lowercase key, letters, numbers and hyphens, e.g. "mara" or "voice".'),
  type: z.enum(['guideline', 'knowledge', 'character', 'prose']),
  name: z.string().min(1),
  description: z.string().min(1).describe(`One line, at most ${STORY_SETUP_DESCRIPTION_MAX} characters.`),
  content: z.string().min(1).optional().describe(
    'Full fragment text. Required for a new fragment. Omit it for a fragment that already exists and whose content is unchanged.',
  ),
})

export const StorySetupSnapshotSchema = z.object({
  story: z.object({
    name: z.string().min(1),
    description: z.string(),
  }).nullable(),
  checklist: z.array(StorySetupChecklistItemSchema).max(20).describe('All seven checklist entries, in order.'),
  fragments: z.array(StorySetupDraftFragmentSchema).max(STORY_SETUP_FRAGMENT_MAX),
})

export type StorySetupDraftFragment = z.infer<typeof StorySetupDraftFragmentSchema>
export type StorySetupChecklistItem = z.infer<typeof StorySetupChecklistItemSchema>
export type StorySetupSnapshot = z.infer<typeof StorySetupSnapshotSchema>

function clip(text: string, max: number): string {
  const clean = text.replace(/\s+/g, ' ').trim()
  return clean.length <= max ? clean : `${clean.slice(0, max - 1).trimEnd()}…`
}

/** Lowercase, hyphenated, at most 50 chars: the shape stored in `meta.storySetupKey`. */
export function normalizeStorySetupKey(key: string): string {
  const slug = key
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 50)
    .replace(/-+$/g, '')
  return slug || 'fragment'
}

/**
 * Bring a snapshot inside the real limits without failing the save: trims
 * text, slugs keys, merges duplicate keys (last wins), and returns the
 * checklist as exactly the seven entries in order, missing ones filled in.
 */
export function normalizeStorySetupSnapshot(snapshot: StorySetupSnapshot): StorySetupSnapshot {
  const byKey = new Map(snapshot.checklist.map(item => [item.key, item]))
  const checklist = STORY_SETUP_CHECKLIST_KEYS.map(key => {
    const item = byKey.get(key)
    return item
      ? { key, status: item.status, note: clip(item.note, STORY_SETUP_NOTE_MAX) }
      : { key, status: 'missing' as const, note: '' }
  })

  const fragments = new Map<string, StorySetupDraftFragment>()
  for (const fragment of snapshot.fragments) {
    const key = normalizeStorySetupKey(fragment.key)
    const content = fragment.content?.trim()
    fragments.delete(key)
    fragments.set(key, {
      key,
      type: fragment.type,
      name: clip(fragment.name, STORY_SETUP_NAME_MAX) || key,
      description: clip(fragment.description, STORY_SETUP_DESCRIPTION_MAX) || clip(fragment.name, STORY_SETUP_DESCRIPTION_MAX),
      ...(content ? { content } : {}),
    })
  }

  const story = snapshot.story && snapshot.story.name.trim()
    ? {
        name: clip(snapshot.story.name, STORY_SETUP_NAME_MAX),
        description: clip(snapshot.story.description, STORY_SETUP_STORY_DESCRIPTION_MAX),
      }
    : null

  return { story, checklist, fragments: [...fragments.values()] }
}

export const StorySetupImageUseSchema = z.enum(['cover', 'portrait', 'reference'])
export type StorySetupImageUse = z.infer<typeof StorySetupImageUseSchema>

export const KeepStorySetupImageSchema = z.object({
  attachmentId: z.string().min(1).describe('An attached image id from the writer\'s messages, e.g. "att-1a2b3c4d5e6f7a8b".'),
  use: StorySetupImageUseSchema.describe(
    'cover: the story\'s cover. portrait: shows a character (or place, or thing) that has a setup fragment; set fragmentKey. reference: a mood, style or setting image kept as an illustration reference.',
  ),
  fragmentKey: z.string().nullable().optional().describe('For portrait: the setup fragment key (or fragment id) the image shows.'),
  name: z.string().min(1).describe('Short name for the image, e.g. "Mara — portrait".'),
  description: z.string().describe('One line on what the image shows.'),
})
