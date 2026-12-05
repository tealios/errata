import { describe, it, expect } from 'vitest'
import {
  generateFragmentId,
  generateBranchId,
  generateFolderId,
  generateConversationId,
  PREFIXES,
} from '@/lib/fragment-ids'

// 4 consonant-vowel pairs: positions 0,2,4,6 consonants; 1,3,5,7 vowels.
const SUFFIX = '(?:[bdfgkmnprstvz][aeiou]){4}'

describe('generateFragmentId', () => {
  it('generates IDs with correct prefix for each built-in type', () => {
    expect(generateFragmentId('prose')).toMatch(new RegExp(`^pr-${SUFFIX}$`))
    expect(generateFragmentId('character')).toMatch(new RegExp(`^ch-${SUFFIX}$`))
    expect(generateFragmentId('guideline')).toMatch(new RegExp(`^gl-${SUFFIX}$`))
    expect(generateFragmentId('knowledge')).toMatch(new RegExp(`^kn-${SUFFIX}$`))
    expect(generateFragmentId('image')).toMatch(new RegExp(`^im-${SUFFIX}$`))
    expect(generateFragmentId('icon')).toMatch(new RegExp(`^ic-${SUFFIX}$`))
  })

  it('generates unique IDs', () => {
    const ids = new Set<string>()
    for (let i = 0; i < 100; i++) {
      ids.add(generateFragmentId('prose'))
    }
    // 65^4 ≈ 17.8M combinations; collisions in 100 are extremely unlikely
    expect(ids.size).toBe(100)
  })

  it('falls back to first 4 chars for unknown types', () => {
    const id = generateFragmentId('custom')
    expect(id).toMatch(new RegExp(`^cust-${SUFFIX}$`))
  })
})

describe('other ID generators', () => {
  it('use the same 8-char suffix', () => {
    expect(generateBranchId()).toMatch(new RegExp(`^br-${SUFFIX}$`))
    expect(generateFolderId()).toMatch(new RegExp(`^fld-${SUFFIX}$`))
    expect(generateConversationId()).toMatch(new RegExp(`^cv-${SUFFIX}$`))
  })
})

describe('PREFIXES', () => {
  it('has entries for all built-in types', () => {
    expect(PREFIXES.prose).toBe('pr')
    expect(PREFIXES.character).toBe('ch')
    expect(PREFIXES.guideline).toBe('gl')
    expect(PREFIXES.knowledge).toBe('kn')
    expect(PREFIXES.image).toBe('im')
    expect(PREFIXES.icon).toBe('ic')
  })
})
