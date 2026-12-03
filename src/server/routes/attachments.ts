import { Elysia, t } from 'elysia'
import { getStory } from '../fragments/storage'
import { saveAttachment, readAttachment, MAX_ATTACHMENT_BYTES } from '../attachments/storage'
import { resolveRoleImageSupport } from '../llm/model-capabilities'

// base64 inflates by 4/3; leave headroom for the data URL prefix.
const MAX_DATA_URL_LENGTH = Math.ceil(MAX_ATTACHMENT_BYTES * 4 / 3) + 128

export function attachmentRoutes(dataDir: string) {
  return new Elysia({ detail: { tags: ['Attachments'] } })
    .post('/stories/:storyId/attachments', async ({ params, body, set }) => {
      const story = await getStory(dataDir, params.storyId)
      if (!story) {
        set.status = 404
        return { error: 'Story not found' }
      }
      if (body.dataUrl.length > MAX_DATA_URL_LENGTH) {
        set.status = 413
        return { error: `Image too large (max ${MAX_ATTACHMENT_BYTES / (1024 * 1024)} MB)` }
      }
      try {
        return await saveAttachment(dataDir, params.storyId, body.dataUrl)
      } catch (err) {
        set.status = 422
        return { error: err instanceof Error ? err.message : 'Could not save image' }
      }
    }, {
      body: t.Object({ dataUrl: t.String() }),
      detail: { summary: 'Upload a pasted image (data URL) for use in chat or generation' },
    })

    .get('/stories/:storyId/attachments/:attachmentId', async ({ params, set }) => {
      const att = await readAttachment(dataDir, params.storyId, params.attachmentId)
      if (!att) {
        set.status = 404
        return { error: 'Attachment not found' }
      }
      return new Response(Buffer.from(att.bytes), {
        headers: {
          'Content-Type': att.mediaType,
          // Ids are random and files are never rewritten.
          'Cache-Control': 'private, max-age=31536000, immutable',
          'X-Content-Type-Options': 'nosniff',
        },
      })
    }, {
      detail: { summary: 'Fetch an uploaded image' },
    })

    .get('/stories/:storyId/model-capabilities', async ({ params, query, set }) => {
      const role = typeof query?.role === 'string' && query.role ? query.role : 'generation.writer'
      try {
        return await resolveRoleImageSupport(dataDir, params.storyId, role)
      } catch (err) {
        set.status = 422
        return { error: err instanceof Error ? err.message : 'Could not resolve model' }
      }
    }, {
      detail: { summary: 'Resolve the model used for an agent role and whether it accepts images' },
    })
}
