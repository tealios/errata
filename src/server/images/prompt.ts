/**
 * The librarian's illustration brief: turn a prose passage (plus optional
 * author direction) into a single image prompt an image model can follow.
 *
 * Image models know nothing about the story, so the brief has to carry the
 * look of every character in frame, the setting, the light, and the story's
 * house style. It must not carry names the model can't draw or plot it can't
 * see — only what a painter would need.
 */

import { generateText } from 'ai'
import { getModel, buildProviderOptions } from '../llm/client'
import { getFragment, getStory, listFragments } from '../fragments/storage'
import { getActiveProseIds } from '../fragments/prose-chain'
import type { Fragment } from '../fragments/schema'

const MAX_PASSAGE_CHARS = 6000
const MAX_PREVIOUS_CHARS = 1500
const MAX_CHARACTER_CHARS = 900
const MAX_CHARACTERS = 5

export const ILLUSTRATION_SYSTEM = `You are the librarian of a novel, briefing an illustrator.

Write ONE prompt for an image model that illustrates the given passage. The image model has never read the story, so the prompt must stand on its own.

- Pick the single most evocative visual moment in the passage. Favour a moment over a summary.
- Describe what is visible: who is in frame and what they look like (from the character notes, never invent a contradicting look), pose and action, setting, time of day, light, weather, mood, and camera framing.
- Refer to people by appearance, not by name. No dialogue, no text, no captions, no lettering in the image.
- If the author gives direction, it wins over your own choice of moment, framing or mood.
- If a house style is given, keep the scene consistent with it but do not restate it; it is added separately.
- One paragraph, 60–140 words. Output only the prompt — no preamble, no quotes, no headings.`

export interface IllustrationContext {
  passage: Fragment
  previous?: string
  characters: Fragment[]
  storyName: string
  storyDescription: string
  houseStyle?: string
  houseStylePlacement?: StylePlacement
}

export type StylePlacement = 'start' | 'end'

function clip(text: string, max: number): string {
  const t = text.trim()
  return t.length > max ? `${t.slice(0, max)}…` : t
}

/** Characters whose name (or first name) appears in the passage, most-mentioned first. */
export function charactersInPassage(passage: string, characters: Fragment[]): Fragment[] {
  const lower = passage.toLowerCase()
  const scored: Array<{ f: Fragment; hits: number }> = []
  for (const f of characters) {
    if (f.archived) continue
    const names = new Set([f.name, f.name.split(/\s+/)[0]].filter((n) => n && n.length >= 3))
    let hits = 0
    for (const name of names) {
      const re = new RegExp(`\\b${name.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'g')
      hits += lower.match(re)?.length ?? 0
    }
    if (hits > 0) scored.push({ f, hits })
  }
  return scored.sort((a, b) => b.hits - a.hits).slice(0, MAX_CHARACTERS).map((s) => s.f)
}

export function buildIllustrationRequest(ctx: IllustrationContext, guidance?: string): string {
  const parts: string[] = []
  parts.push(`Story: ${ctx.storyName}${ctx.storyDescription ? ` — ${clip(ctx.storyDescription, 400)}` : ''}`)
  if (ctx.characters.length > 0) {
    parts.push('Character notes (for appearance):')
    for (const c of ctx.characters) {
      parts.push(`- ${c.name}: ${clip(c.content || c.description, MAX_CHARACTER_CHARS)}`)
    }
  }
  if (ctx.previous) parts.push(`Just before this passage:\n${clip(ctx.previous, MAX_PREVIOUS_CHARS)}`)
  parts.push(`Passage to illustrate:\n${clip(ctx.passage.content, MAX_PASSAGE_CHARS)}`)
  if (guidance?.trim()) parts.push(`Author's direction:\n${guidance.trim()}`)
  if (ctx.houseStyle?.trim()) parts.push(`House style:\n${ctx.houseStyle.trim()}`)
  return parts.join('\n\n')
}

export async function loadIllustrationContext(
  dataDir: string,
  storyId: string,
  fragmentId: string,
): Promise<IllustrationContext> {
  const story = await getStory(dataDir, storyId)
  if (!story) throw new Error('Story not found')
  const passage = await getFragment(dataDir, storyId, fragmentId)
  if (!passage) throw new Error('Passage not found')

  const activeIds = await getActiveProseIds(dataDir, storyId)
  const idx = activeIds.indexOf(fragmentId)
  let previous: string | undefined
  if (idx > 0) {
    const prev = await getFragment(dataDir, storyId, activeIds[idx - 1])
    if (prev?.type === 'prose') previous = prev.content.slice(-MAX_PREVIOUS_CHARS)
  }

  const allCharacters = await listFragments(dataDir, storyId, 'character')
  return {
    passage,
    previous,
    characters: charactersInPassage(passage.content, allCharacters),
    storyName: story.name,
    storyDescription: story.description,
    houseStyle: story.settings.imageStyle,
    houseStylePlacement: story.settings.imageStylePlacement,
  }
}

/** Put the house style before or after a prompt, unless it's already in there. */
export function withHouseStyle(prompt: string, houseStyle?: string, placement: StylePlacement = 'end'): string {
  const style = houseStyle?.trim()
  if (!style || prompt.includes(style)) return prompt.trim()
  return placement === 'start' ? `${style}\n\n${prompt.trim()}` : `${prompt.trim()}\n\n${style}`
}

export async function writeIllustrationPrompt(
  dataDir: string,
  storyId: string,
  fragmentId: string,
  guidance?: string,
): Promise<string> {
  const ctx = await loadIllustrationContext(dataDir, storyId, fragmentId)
  const story = await getStory(dataDir, storyId)
  const resolved = await getModel(dataDir, storyId, { role: 'librarian.illustrate' })
  const providerOptions = buildProviderOptions(story?.settings.disableThinking ?? false, resolved) as
    | Parameters<typeof generateText>[0]['providerOptions']
    | undefined

  const result = await generateText({
    model: resolved.model,
    temperature: resolved.temperature,
    providerOptions,
    system: ILLUSTRATION_SYSTEM,
    prompt: buildIllustrationRequest(ctx, guidance),
  })
  const prompt = result.text.trim().replace(/^["'“]+|["'”]+$/g, '').trim()
  if (!prompt) throw new Error('The librarian returned an empty image prompt')
  // Bare brief: the route adds the house style where the story wants it.
  return prompt
}
