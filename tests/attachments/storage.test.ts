import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { createTempDir } from '../setup'
import {
  saveAttachment,
  readAttachment,
  parseImageDataUrl,
  isAttachmentId,
  loadImageParts,
  MAX_ATTACHMENT_BYTES,
} from '../../src/server/attachments/storage'

// 1x1 transparent PNG
const PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII='
const PNG_DATA_URL = `data:image/png;base64,${PNG_B64}`

describe('attachments storage', () => {
  let dataDir: string
  let cleanup: () => Promise<void>

  beforeEach(async () => {
    const tmp = await createTempDir()
    dataDir = tmp.path
    cleanup = tmp.cleanup
  })

  afterEach(async () => {
    await cleanup()
  })

  it('parses image data URLs and rejects non-images', () => {
    const parsed = parseImageDataUrl(PNG_DATA_URL)
    expect(parsed?.mediaType).toBe('image/png')
    expect(parsed?.bytes.length).toBeGreaterThan(0)
    expect(parseImageDataUrl('data:text/plain;base64,aGk=')).toBeNull()
    expect(parseImageDataUrl('not a data url')).toBeNull()
  })

  it('saves and reads back an image', async () => {
    const att = await saveAttachment(dataDir, 'story-1', PNG_DATA_URL)
    expect(isAttachmentId(att.id)).toBe(true)
    expect(att.mediaType).toBe('image/png')

    const read = await readAttachment(dataDir, 'story-1', att.id)
    expect(read?.mediaType).toBe('image/png')
    expect(Buffer.from(read!.bytes).toString('base64')).toBe(PNG_B64)
  })

  it('returns null for unknown or unsafe ids', async () => {
    expect(await readAttachment(dataDir, 'story-1', 'att-doesnotexist')).toBeNull()
    expect(await readAttachment(dataDir, 'story-1', '../../config')).toBeNull()
    expect(isAttachmentId('../x')).toBe(false)
  })

  it('rejects oversized images', async () => {
    const big = Buffer.alloc(MAX_ATTACHMENT_BYTES + 1).toString('base64')
    await expect(saveAttachment(dataDir, 'story-1', `data:image/png;base64,${big}`)).rejects.toThrow(/too large/i)
  })

  it('loadImageParts skips missing ids', async () => {
    const att = await saveAttachment(dataDir, 'story-1', PNG_DATA_URL)
    const parts = await loadImageParts(dataDir, 'story-1', [att.id, 'att-missing00'])
    expect(parts).toHaveLength(1)
    expect(parts[0]).toMatchObject({ type: 'image', mediaType: 'image/png' })
  })

  it('isolates attachments per story', async () => {
    const att = await saveAttachment(dataDir, 'story-1', PNG_DATA_URL)
    expect(await readAttachment(dataDir, 'story-2', att.id)).toBeNull()
  })
})
