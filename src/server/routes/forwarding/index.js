import H2o2 from '@hapi/h2o2'

import { config } from '#/config/config.js'
import { createLogger } from '#/server/common/helpers/logging/logger.js'

const logger = createLogger()

const insFrontendPaths = ['/auth/next']

export const isForwardedPath = (path) =>
  insFrontendPaths.some(
    (forwardedPath) =>
      path === forwardedPath || path.startsWith(`${forwardedPath}/`)
  )

const forwardTo = (internalUrl) => ({
  proxy: {
    mapUri: (request) => ({
      uri: `${internalUrl}${request.path}${request.url.search}`
    }),
    passThrough: true,
    localStatePassThrough: true,
    xforward: true
  }
})

const forwardingRoutes = (internalUrl) =>
  insFrontendPaths.flatMap((forwardedPath) =>
    [forwardedPath, `${forwardedPath}/{path*}`].map((path) => ({
      method: '*',
      path,
      options: {
        plugins: { blankie: false },
        payload: { output: 'stream', parse: false }
      },
      handler: forwardTo(internalUrl)
    }))
  )

export const forwarding = {
  plugin: {
    name: 'forwarding',
    async register(server) {
      const internalUrl = config.get('tradeImportsInsFrontend.internalUrl')
      if (!internalUrl) {
        logger.info(
          'No Trade Imports INS Frontend internal URL set, nothing forwarded'
        )
        return
      }

      const insFrontendInternalUrl = internalUrl.replace(/\/$/, '')
      await server.register(H2o2)
      server.route(forwardingRoutes(insFrontendInternalUrl))
      logger.info(
        `Forwarding ${insFrontendPaths.join(', ')} to the Trade Imports INS Frontend at ${insFrontendInternalUrl}`
      )
    }
  }
}
