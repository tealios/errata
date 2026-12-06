// API Client - Re-exports all modules for backward compatibility

// Types
export * from './types'

// API Modules
export { stories } from './stories'
export { fragments } from './fragments'
export { generation } from './generation'
export { librarian } from './librarian'
export { config, type OpenRouterCatalogModel, type ConnectionTestResult } from './config'
export { proseChain } from './prose-chain'
export { plugins } from './plugins'
export { settings } from './settings'
export { blocks } from './blocks'
export { branches } from './branches'
export { chapters } from './chapters'
export { characterChat } from './character-chat'
export { agentBlocks } from './agent-blocks'
export { agents } from './agents'
export { tokenUsage } from './token-usage'
export { folders } from './folders'
export { sharing } from './sharing'
export { erratanet } from './erratanet'
export { storySetup } from './story-setup'
export { attachments } from './attachments'
export { images, draftImageUrl } from './images'
export type {
  IllustrationMode,
  ImageModelInfo,
  ImagePrice,
  ReferenceImage,
  ReferenceSource,
  ReferenceCatalog,
  ImageKind,
  DraftBatch,
  DraftImage,
  ImageGenerationConfig,
  ImageGenerationStatus,
  GeneratedImage,
  GenerateIllustrationsResult,
} from './images'
export type { UploadedAttachment, ModelImageCapability } from './attachments'
export type {
  StorySetupChecklistItem,
  StorySetupChecklistKey,
  StorySetupDraftFragment,
  KeptStorySetupImage,
  StorySetupMessage,
  StorySetupPlan,
  StorySetupResult,
} from './story-setup'

// HTTP Client utilities (exported for advanced use cases)
export { apiFetch, fetchStream, fetchEventStream, ApiError } from './client'

// Combined API object for backward compatibility
import { stories } from './stories'
import { fragments } from './fragments'
import { generation } from './generation'
import { librarian } from './librarian'
import { config } from './config'
import { proseChain } from './prose-chain'
import { plugins } from './plugins'
import { settings } from './settings'
import { blocks } from './blocks'
import { branches } from './branches'
import { chapters } from './chapters'
import { characterChat } from './character-chat'
import { agentBlocks } from './agent-blocks'
import { agents } from './agents'
import { tokenUsage } from './token-usage'
import { folders } from './folders'
import { sharing } from './sharing'
import { erratanet } from './erratanet'
import { storySetup } from './story-setup'
import { attachments } from './attachments'
import { images } from './images'

export const api = {
  stories,
  fragments,
  generation,
  librarian,
  config,
  proseChain,
  plugins,
  settings,
  blocks,
  branches,
  chapters,
  characterChat,
  agentBlocks,
  agents,
  tokenUsage,
  folders,
  sharing,
  erratanet,
  storySetup,
  attachments,
  images,
}
