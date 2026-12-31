import { config } from '#/config/config.js'
import { errorAssetsFolder } from '#/server/routes/forwarding/kept-paths.js'

/** The methods the built error-page assets are served under. */
export const staticFilesRouteMethods = ['GET']

export const serveStaticFiles = {
  plugin: {
    name: 'staticFiles',
    register(server) {
      server.route({
        options: {
          auth: false,
          cache: {
            expiresIn: config.get('staticCacheTimeout'),
            privacy: 'private'
          }
        },
        method: staticFilesRouteMethods,
        path: `${errorAssetsFolder}/{param*}`,
        handler: {
          directory: {
            path: '.',
            index: false,
            listing: false
          }
        }
      })
    }
  }
}
