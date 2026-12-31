import inert from '@hapi/inert'

import { health } from '../routes/health/index.js'
import { forwarding } from '../routes/forwarding/index.js'
import { errorAssetsFolder } from '../routes/forwarding/kept-paths.js'
import {
  serveStaticFiles,
  staticFilesRouteMethods
} from './serve-static-files.js'
import { config } from '#/config/config.js'

const builtErrorAssets = {
  routeMethods: staticFilesRouteMethods,
  register: (server) => server.register(serveStaticFiles)
}

const viteErrorAssets = {
  routeMethods: ['*'],
  async register(server) {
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
}

export const router = {
  plugin: {
    name: 'router',
    async register(server) {
      const errorAssets =
        config.get('isProduction') || config.get('isTest')
          ? builtErrorAssets
          : viteErrorAssets
      await server.register([inert])
      await server.register([health])
      await server.register({
        plugin: forwarding,
        options: { errorAssetsRouteMethods: errorAssets.routeMethods }
      })
      await errorAssets.register(server)
    }
  }
}
