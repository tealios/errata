import { Elysia } from 'elysia'
import { openapi } from '@elysiajs/openapi'
import { pluginRegistry } from './plugins/registry'
import { getRuntimePluginUi } from './plugins/runtime-ui'
import { dirname, extname, resolve } from 'node:path'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'

import { storyRoutes } from './routes/stories'
import { branchRoutes } from './routes/branches'
import { fragmentRoutes } from './routes/fragments'
import { blockRoutes } from './routes/blocks'
import { librarianRoutes } from './routes/librarian'
import { characterChatRoutes } from './routes/character-chat'
import { attachmentRoutes } from './routes/attachments'
import { generationRoutes } from './routes/generation'
import { proseChainRoutes } from './routes/prose-chain'
import { configRoutes } from './routes/config'
import { agentBlockRoutes } from './routes/agent-blocks'
import { tokenUsageRoutes } from './routes/token-usage'
import { folderRoutes } from './routes/folders'
import { sharingRoutes } from './routes/sharing'
import { erratanetRoutes } from './routes/erratanet'
import { erratanetAgentConfigRoutes } from './routes/erratanet-agent-config'
import { storySetupRoutes } from './routes/story-setup'
import { imageRoutes } from './routes/images'

const DATA_DIR = process.env.DATA_DIR ?? './data'

function contentTypeForPath(path: string): string {
  const ext = extname(path).toLowerCase()
  switch (ext) {
    case '.html': return 'text/html; charset=utf-8'
    case '.css': return 'text/css; charset=utf-8'
    case '.js': return 'application/javascript; charset=utf-8'
    case '.json': return 'application/json; charset=utf-8'
    case '.svg': return 'image/svg+xml'
    case '.png': return 'image/png'
    case '.jpg':
    case '.jpeg': return 'image/jpeg'
    case '.gif': return 'image/gif'
    case '.ico': return 'image/x-icon'
    case '.woff': return 'font/woff'
    case '.woff2': return 'font/woff2'
    default: return 'application/octet-stream'
  }
}

export function createApp(dataDir: string = DATA_DIR) {
  const app = new Elysia({ prefix: '/api' })
    .use(openapi({
      documentation: {
        info: {
          title: 'Errata API',
          version: '1.0.0',
          description: 'AI-assisted writing app built around a fragment system.',
        },
        tags: [
          { name: 'Stories', description: 'Story CRUD, export/import, and settings' },
          { name: 'Branches', description: 'Timeline branching and switching' },
          { name: 'Fragments', description: 'Fragment CRUD, versioning, tags, refs, and reordering' },
          { name: 'Prose Chain', description: 'Ordered prose sections with variation switching' },
          { name: 'Blocks', description: 'Context block configuration and custom blocks' },
          { name: 'Generation', description: 'LLM prose generation (streaming)' },
          { name: 'Librarian', description: 'Background analysis, chat, and fragment refinement' },
          { name: 'Character Chat', description: 'In-character conversations' },
          { name: 'Story Setup', description: 'Conversational planning for new stories' },
          { name: 'Config', description: 'Global provider management and model discovery' },
          { name: 'Agent Blocks', description: 'Per-agent context block configuration' },
          { name: 'Token Usage', description: 'Session and project token tracking' },
          { name: 'Folders', description: 'Fragment folder organization' },
          { name: 'Plugins', description: 'Plugin listing and UI asset serving' },
        ],
      },
    }))
    .get('/health', () => ({ status: 'ok' }), { detail: { tags: ['App'], summary: 'Health check' } })

    // --- Plugins ---
    .get('/plugins', () => {
      return pluginRegistry.listAll().map((p) => {
        const runtimeUi = getRuntimePluginUi(p.manifest.name)
        if (!runtimeUi) return p.manifest

        return {
          ...p.manifest,
          panel: p.manifest.panel
            ? {
              ...p.manifest.panel,
              mode: 'iframe',
              url: `/api/plugins/${p.manifest.name}/ui/`,
            }
            : undefined,
        }
      })
    }, { detail: { tags: ['Plugins'], summary: 'List all plugins' } })
    .get('/plugins/:pluginName/ui/*', async ({ params, set }) => {
      const runtimeUi = getRuntimePluginUi(params.pluginName)
      if (!runtimeUi) {
        set.status = 404
        return { error: 'Plugin UI not found' }
      }

      const requestedAsset = (params as Record<string, string>)['*'] ?? ''
      const entryPath = resolve(runtimeUi.pluginRoot, runtimeUi.entryFile)
      const baseDir = dirname(entryPath)
      const targetPath = requestedAsset ? resolve(baseDir, requestedAsset) : entryPath

      const normalizedRoot = runtimeUi.pluginRoot.replace(/\\/g, '/').toLowerCase()
      const normalizedTarget = targetPath.replace(/\\/g, '/').toLowerCase()
      if (!normalizedTarget.startsWith(`${normalizedRoot}/`) && normalizedTarget !== normalizedRoot) {
        set.status = 403
        return { error: 'Access denied' }
      }

      if (!existsSync(targetPath)) {
        set.status = 404
        return { error: 'Plugin asset not found' }
      }

      // Node fs rather than the Bun file API: this server also runs under plain Node.js
      // (the Android build embeds it in a Node runtime).
      return new Response(await readFile(targetPath), {
        headers: {
          'content-type': contentTypeForPath(targetPath),
          'cache-control': 'no-cache',
        },
      })
    }, { detail: { tags: ['Plugins'], summary: 'Serve plugin UI assets' } })

    // --- Route modules ---
    .use(storyRoutes(dataDir))
    .use(branchRoutes(dataDir))
    .use(fragmentRoutes(dataDir))
    .use(blockRoutes(dataDir))
    .use(librarianRoutes(dataDir))
    .use(characterChatRoutes(dataDir))
    .use(attachmentRoutes(dataDir))
    .use(generationRoutes(dataDir))
    .use(proseChainRoutes(dataDir))
    .use(configRoutes(dataDir))
    .use(agentBlockRoutes(dataDir))
    .use(tokenUsageRoutes(dataDir))
    .use(folderRoutes(dataDir))
    .use(sharingRoutes(dataDir))
    .use(erratanetRoutes(dataDir))
    .use(erratanetAgentConfigRoutes(dataDir))
    .use(storySetupRoutes(dataDir))
    .use(imageRoutes(dataDir))

  // Mount plugin routes
  for (const plugin of pluginRegistry.listAll()) {
    if (plugin.routes) {
      const pluginApp = new Elysia({ prefix: `/plugins/${plugin.manifest.name}` })
      plugin.routes(pluginApp as unknown as Elysia)
      app.use(pluginApp)
    }
  }

  return app
}
