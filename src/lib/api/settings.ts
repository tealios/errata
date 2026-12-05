import { apiFetch } from './client'
import type { CustomFragmentType, StoryMeta } from './types'

export const settings = {
  update: (storyId: string, data: {
    enabledPlugins?: string[]
    outputFormat?: 'plaintext' | 'markdown'
    summarizationThreshold?: number
    maxSteps?: number
    modelOverrides?: Record<string, { providerId?: string | null; modelId?: string | null; temperature?: number | null }>
    // Legacy fields (backward compat)
    providerId?: string | null
    modelId?: string | null
    generationMode?: 'standard' | 'prewriter'
    clarifyBeforeGenerate?: boolean
    prewriterReasoning?: 'short' | 'normal' | 'extensive'
    disableLibrarianAutoAnalysis?: boolean
    autoApplyLibrarianSuggestions?: boolean
    disableLibrarianDirections?: boolean
    disableLibrarianSuggestions?: boolean
    contextOrderMode?: 'simple' | 'advanced'
    fragmentOrder?: string[]
    customFragmentTypes?: CustomFragmentType[]
    contextCompact?: { type: 'proseLimit' | 'maxTokens' | 'maxCharacters'; value: number }
    summaryCompact?: { maxCharacters: number; targetCharacters: number }
    enableHierarchicalSummary?: boolean
    guidedContinuePrompt?: string
    guidedSceneSettingPrompt?: string
    guidedSuggestPrompt?: string
    imageStyle?: string
    imageStylePlacement?: 'start' | 'end'
    imageReferences?: string[]
    disableThinking?: boolean
    expandThoughtsByDefault?: boolean
  }) =>
    apiFetch<StoryMeta>(`/stories/${storyId}/settings`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),
}
