import { describe, expect, it } from 'vitest'
import { formatImagePrice } from '@/lib/image-price'

describe('formatImagePrice', () => {
  it('formats a flat per-image price', () => {
    expect(formatImagePrice({ unit: 'image', from: 0.022, to: 0.022 })).toBe('$0.022 / image')
    expect(formatImagePrice({ unit: 'image', from: 0.1, to: 0.1 })).toBe('$0.10 / image')
    expect(formatImagePrice({ unit: 'image', from: 1.5, to: 1.5 })).toBe('$1.50 / image')
  })

  it('formats a range across variants', () => {
    expect(formatImagePrice({ unit: 'image', from: 0.0075, to: 0.055 })).toBe('$0.0075–0.055 / image')
  })

  it('scales token prices to per million', () => {
    expect(formatImagePrice({ unit: 'token', from: 0.00003, to: 0.00003 })).toBe('$30 / M tokens')
    expect(formatImagePrice({ unit: 'token', from: 0.0000016, to: 0.0000016 })).toBe('$1.60 / M tokens')
  })

  it('names megapixel and request units', () => {
    expect(formatImagePrice({ unit: 'megapixel', from: 0.03, to: 0.03 })).toBe('$0.03 / MP')
    expect(formatImagePrice({ unit: 'request', from: 0.04, to: 0.04 })).toBe('$0.04 / request')
  })

  it('says free and handles missing prices', () => {
    expect(formatImagePrice({ unit: 'image', from: 0, to: 0 })).toBe('Free')
    expect(formatImagePrice(undefined)).toBeNull()
  })
})
