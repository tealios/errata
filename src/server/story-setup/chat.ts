import { createStreamingRunner } from '../agents/create-streaming-runner'
import { tool } from 'ai'
import { toModelMessages, type ChatTranscriptMessage } from '../agents/tool-record'
import { toModelMessagesWithImages } from '../attachments/messages'
import { imageSupportForResolved } from '../llm/model-capabilities'
import { KeepStorySetupImageSchema, StorySetupSnapshotSchema, normalizeStorySetupSnapshot } from './schema'
import { listStorySetupFragmentContext, syncStorySetupSnapshot } from './sync'
import { keepStorySetupImage } from './images'

export interface StorySetupChatOptions {
  messages: ChatTranscriptMessage[]
}

/**
 * Name each user turn's attachments in its text, so the model can point
 * keepSetupImage at a specific image even when it can't see the pixels.
 */
export function labelAttachedImages(messages: ChatTranscriptMessage[]): ChatTranscriptMessage[] {
  return messages.map(message => {
    if (message.role !== 'user' || !message.images?.length) return message
    const label = `[Attached images: ${message.images.join(', ')}]`
    return { ...message, content: message.content.trim() ? `${message.content}\n\n${label}` : label }
  })
}

export const storySetupChat = createStreamingRunner<StorySetupChatOptions>({
  name: 'story-setup.chat',
  role: 'story-setup.chat',
  buildContext: false,
  readOnly: true,
  extraContext: async ({ dataDir, storyId }) => {
    const { setupFragments, referenceFragments } = await listStorySetupFragmentContext(dataDir, storyId)
    return {
      storySetupFragments: setupFragments,
      storySetupReferenceFragments: referenceFragments,
    }
  },
  tools: ({ dataDir, storyId }) => ({
    updateStorySetup: tool({
      description: 'Save the working story details and fragments, and replace the visible checklist before asking the writer the next question. Nothing is saved unless this call succeeds; if it returns an error, fix the input and call it again before replying.',
      inputSchema: StorySetupSnapshotSchema,
      execute: async (input) => {
        const { story, checklist, fragments } = normalizeStorySetupSnapshot(input)
        const saved = await syncStorySetupSnapshot(dataDir, storyId, { story, fragments })
        return {
          saved: true,
          covered: checklist.filter(item => item.status === 'covered').length,
          checklist,
          story: saved.story,
          fragments: saved.fragments,
        }
      },
    }),
    keepSetupImage: tool({
      description: 'Keep an image the writer attached as part of the story: its cover, the portrait of a setup fragment (a character, place or thing), or an illustration reference for mood and style. Only for images the writer attached in this conversation.',
      inputSchema: KeepStorySetupImageSchema,
      execute: async (input) => keepStorySetupImage(dataDir, storyId, input),
    }),
  }),
  toolChoice: 'auto',
  // Room for image keeps, a failed save and its corrected retry, and the reply.
  maxSteps: 8,
  messages: async ({ opts, dataDir, storyId, resolvedModel }) => {
    if (opts.messages.length === 0) {
      return [{
        role: 'user',
        content: 'Begin the story setup conversation. Ask what starting point I have, and make it clear that an incomplete idea is welcome.',
      }]
    }
    const hasImages = opts.messages.some(m => m.role === 'user' && (m.images?.length ?? 0) > 0)
    const supportsImages = hasImages ? (await imageSupportForResolved(dataDir, resolvedModel)).images : false
    return toModelMessagesWithImages(toModelMessages(labelAttachedImages(opts.messages)), {
      dataDir,
      storyId,
      supportsImages,
    })
  },
})
