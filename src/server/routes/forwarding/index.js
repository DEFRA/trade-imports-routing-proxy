import H2o2 from '@hapi/h2o2'

import { config } from '#/config/config.js'
import { createLogger } from '#/server/common/helpers/logging/logger.js'
import { tenantFields } from '#/server/common/helpers/logging/log-fields.js'

const logger = createLogger()

const upstreams = [
  {
    name: 'Trade Imports INS Frontend',
    internalUrlSetting: 'tradeImportsInsFrontend.internalUrl',
    forwardedPath: '/auth/next',
    strippedPrefix: ''
  },
  {
    name: 'Trade Imports INS Administration',
    internalUrlSetting: 'tradeImportsInsAdministration.internalUrl',
    forwardedPath: '/administration/next',
    strippedPrefix: '/administration'
  }
]

const isUnder = (path, forwardedPath) =>
  path === forwardedPath || path.startsWith(`${forwardedPath}/`)

export const isForwardedPath = (path) =>
  upstreams.some(({ forwardedPath }) => isUnder(path, forwardedPath))

const forwardTo = (internalUrl, strippedPrefix) => ({
  proxy: {
    mapUri: (request) => ({
      uri: `${internalUrl}${request.path.slice(strippedPrefix.length)}${request.url.search}`,
      headers: strippedPrefix ? { 'x-forwarded-prefix': strippedPrefix } : {}
    }),
    passThrough: true,
    localStatePassThrough: true,
    xforward: true
  }
})

const forwardingRoutes = ({ forwardedPath, strippedPrefix }, internalUrl) =>
  [forwardedPath, `${forwardedPath}/{path*}`].map((path) => ({
    method: '*',
    path,
    options: {
      plugins: { 'content-security-policy': false },
      payload: { output: 'stream', parse: false }
    },
    handler: forwardTo(internalUrl, strippedPrefix)
  }))

export const forwarding = {
  plugin: {
    name: 'forwarding',
    async register(server) {
      await server.register(H2o2)
      for (const upstream of upstreams) {
        const internalUrl = config
          .get(upstream.internalUrlSetting)
          ?.replace(/\/$/, '')
        const upstreamFields = tenantFields({
          upstream: upstream.name,
          forwardedPath: upstream.forwardedPath
        })
        if (!internalUrl) {
          logger.info(
            upstreamFields,
            'Upstream internal URL not set, path not forwarded'
          )
          continue
        }

        server.route(forwardingRoutes(upstream, internalUrl))
        logger.info(
          { ...upstreamFields, url: { full: internalUrl } },
          'Forwarding path to upstream'
        )
      }
    }
  }
}
