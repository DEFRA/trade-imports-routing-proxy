import inert from '@hapi/inert'

import { health } from '../routes/health/index.js'
import { forwarding } from '../routes/forwarding/index.js'
import { errorAssetsFolder } from '../routes/forwarding/kept-paths.js'
import { serveStaticFiles } from './serve-static-files.js'
import { config } from '#/config/config.js'

async function registerStaticAssets(server) {
  if (config.get('isProduction') || config.get('isTest')) {
    await server.register(serveStaticFiles)
    return
  }

  const createViteServer = (await import('vite')).createServer
  const vite = await createViteServer({
    server: { middlewareMode: true },
    appType: 'custom'
  })

  await server.register({
    plugin: (await import('@defra/hapi-connect')).default,
    options: {
      path: errorAssetsFolder,
      middleware: [vite.middlewares]
    }
  })
}

export const router = {
  plugin: {
    name: 'router',
    async register(server) {
      await server.register([inert])
      await server.register([health])
      await server.register([forwarding])
      await registerStaticAssets(server)
    }
  }
}
