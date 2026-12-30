import Boom from '@hapi/boom'

import { config } from '#/config/config.js'

export const serveStaticFiles = {
  plugin: {
    name: 'staticFiles',
    register(server) {
      const assetFilesPath = `${config.get('assetPath')}/{param*}`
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
