import { describe, it, expect } from 'vitest'
import { filterCatalog } from '@/components/settings/OpenRouterModelInput'

const m = (id: string, name: string) => ({ id, name, isFree: false, supportsImages: false, supportsTools: true })
const MODELS = [
  m('openai/gpt-5.2', 'OpenAI: GPT-5.2'),
  m('deepseek/deepseek-v4-flash', 'DeepSeek: V4 Flash'),
  m('anthropic/claude-opus-4.6', 'Anthropic: Claude Opus 4.6'),
  m('moonshotai/kimi-k2.6', 'MoonshotAI: Kimi K2.6'),
]

describe('filterCatalog', () => {
  it('returns everything for an empty query', () => {
    expect(filterCatalog(MODELS, '  ')).toHaveLength(4)
  })
  it('matches every term across id and name', () => {
    expect(filterCatalog(MODELS, 'claude opus').map(x => x.id)).toEqual(['anthropic/claude-opus-4.6'])
    expect(filterCatalog(MODELS, 'moonshot k2')).toHaveLength(1)
    expect(filterCatalog(MODELS, 'gemini')).toEqual([])
  })
  it('ranks slug-prefix matches first', () => {
    expect(filterCatalog(MODELS, 'deepseek')[0].id).toBe('deepseek/deepseek-v4-flash')
    expect(filterCatalog(MODELS, 'kimi')[0].id).toBe('moonshotai/kimi-k2.6')
  })
})
