export const PREFIXES: Record<string, string> = {
  prose: 'pr',
  character: 'ch',
  guideline: 'gl',
  knowledge: 'kn',
  image: 'im',
  icon: 'ic',
  marker: 'mk',
  summary: 'sm',
}

// Consonant-vowel alternation produces pronounceable, LLM-friendly IDs.
// 13 consonants × 5 vowels = 65 combos per pair; 4 pairs (8 chars) ≈ 17.8M unique IDs per type.
// IDs generated before this change have 3 pairs (6 chars) and remain valid.
const CONSONANTS = 'bdfgkmnprstvz'
const VOWELS = 'aeiou'
const PAIRS = 4

function pronounceableSuffix(): string {
  const chars: string[] = []
  for (let i = 0; i < PAIRS * 2; i++) {
    const pool = i % 2 === 0 ? CONSONANTS : VOWELS
    chars.push(pool[Math.floor(Math.random() * pool.length)])
  }
  return chars.join('')
}

export function generateFragmentId(type: string): string {
  const prefix = PREFIXES[type] ?? type.slice(0, 4).toLowerCase()
  return `${prefix}-${pronounceableSuffix()}`
}

export function generateBranchId(): string {
  return `br-${pronounceableSuffix()}`
}

export function generateFolderId(): string {
  return `fld-${pronounceableSuffix()}`
}

export function generateConversationId(): string {
  return `cv-${pronounceableSuffix()}`
}
