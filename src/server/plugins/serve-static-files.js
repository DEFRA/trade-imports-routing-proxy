import Boom from '@hapi/boom'

import { config } from '#/config/config.js'
import { errorAssetsFolder } from '#/server/routes/forwarding/kept-paths.js'

export const serveStaticFiles = {
  plugin: {
    name: 'staticFiles',
    register(server) {
      const assetFilesPath = `${errorAssetsFolder}/{param*}`
      server.route([
        {
          options: {
            auth: false,
            cache: {
              expiresIn: config.get('staticCacheTimeout'),
              privacy: 'private'
            }
          },
          method: 'GET',
          path: assetFilesPath,
          handler: {
            directory: {
              path: '.',
              index: false,
              listing: false
            }
          }
        },
        {
          options: { auth: false },
          method: '*',
          path: assetFilesPath,
          handler() {
            throw Boom.notFound()
          }
        }
      ])
    }
  }
}
