import { describe, expect, it } from 'vitest'
import { resolveModel } from '@/lib/model-role-helpers'
import { formatContextLength, formatTokenPrice } from '@/lib/model-format'
import type { GlobalConfigSafe, StoryMeta } from '@/lib/api/types'

const globalConfig = {
  defaultProviderId: 'p-ds',
  providers: [
    { id: 'p-ds', name: 'DeepSeek', preset: 'deepseek', baseURL: '', apiKey: '', defaultModel: 'deepseek-chat', enabled: true, createdAt: '' },
    { id: 'p-or', name: 'OpenRouter', preset: 'openrouter', baseURL: '', apiKey: '', defaultModel: 'openai/gpt-5', enabled: true, createdAt: '' },
  ],
} as unknown as GlobalConfigSafe

const settings = (modelOverrides: Record<string, { providerId?: string | null; modelId?: string | null }>) =>
  ({ modelOverrides }) as unknown as StoryMeta['settings']

describe('resolveModel', () => {
  it("falls back to the default provider's default model", () => {
    expect(resolveModel('librarian.chat', settings({}), globalConfig)).toBe('deepseek-chat')
  })

  it("uses the nearest provider's default model when no model is set", () => {
    expect(resolveModel('librarian.chat', settings({ librarian: { providerId: 'p-or' } }), globalConfig)).toBe('openai/gpt-5')
  })

  it('takes the first model id along the chain', () => {
    expect(resolveModel('librarian.chat', settings({
      'librarian.chat': { modelId: 'x/own' },
      librarian: { providerId: 'p-or', modelId: 'x/parent' },
    }), globalConfig)).toBe('x/own')
    expect(resolveModel('librarian.chat', settings({ generation: { providerId: 'p-or', modelId: 'x/gen' } }), globalConfig)).toBe('x/gen')
  })

  it('returns null when nothing is configured', () => {
    expect(resolveModel('generation', settings({}), { providers: [], defaultProviderId: null } as unknown as GlobalConfigSafe)).toBeNull()
  })
})

describe('model formatting', () => {
  it('formats per-million token prices as in / out', () => {
    expect(formatTokenPrice(0.27, 1.1)).toBe('$0.27 / $1.10')
    expect(formatTokenPrice(3, 15)).toBe('$3 / $15')
    expect(formatTokenPrice(0, 0)).toBe('Free')
    expect(formatTokenPrice(undefined, undefined)).toBeNull()
  })

  it('formats context length compactly', () => {
    expect(formatContextLength(128_000)).toBe('128K')
    expect(formatContextLength(1_048_576)).toBe('1M')
    expect(formatContextLength(32_768)).toBe('33K')
    expect(formatContextLength(undefined)).toBeNull()
  })
})
