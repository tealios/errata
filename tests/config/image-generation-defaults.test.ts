import { describe, expect, it } from 'vitest'
import { ImageGenerationConfigSchema } from '@/server/config/schema'

describe('image generation config defaults', () => {
  it('draws one draft at a time unless told otherwise', () => {
    expect(ImageGenerationConfigSchema.parse(undefined).defaultCount).toBe(1)
    expect(ImageGenerationConfigSchema.parse({}).defaultCount).toBe(1)
  })
})
