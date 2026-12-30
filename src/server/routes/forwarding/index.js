import Boom from '@hapi/boom'
import H2o2 from '@hapi/h2o2'

import { config } from '#/config/config.js'
import { createLogger } from '#/server/common/helpers/logging/logger.js'
import { tenantFields } from '#/server/common/helpers/logging/log-fields.js'
import {
  defaultBackendHeaders,
  stripChooseAndLogForwardedHeaders
} from './forwarded-headers.js'
import { errorAssetsFolder, isKeptPath } from './kept-paths.js'
import { mergeRepeatedSlashes } from './merge-slashes.js'
import { readRouting } from './routing-config.js'

const logger = createLogger()

const streamedPayload = { output: 'stream', parse: false }

const forwardTo = ({ address, readTimeoutMs }, upstreamPath) => ({
  proxy: {
    mapUri: (request) => ({
      uri: `${address}${upstreamPath(request)}${request.url.search}`,
      headers: request.pre.forwardedHeaders
    }),
    passThrough: true,
    localStatePassThrough: true,
    xforward: false,
    ...(readTimeoutMs === undefined ? {} : { timeout: readTimeoutMs })
  }
})

const forwardingOptions = (upstream, trustedHops) => ({
  payload: streamedPayload,
  security: false,
  pre: [
    {
      method: stripChooseAndLogForwardedHeaders(upstream, trustedHops),
      assign: 'forwardedHeaders'
    }
  ]
})

const locationRoutes = (location, trustedHops) => [
  {
    method: '*',
    path: location.path,
    options: { payload: streamedPayload },
    handler: (request, h) =>
      h.redirect(`${location.path}/${request.url.search}`).permanent()
  },
  {
    method: '*',
    path: `${location.path}/{path*}`,
    options: forwardingOptions(location, trustedHops),
    handler: forwardTo(location, (request) =>
      request.path.slice(location.path.length)
    )
  }
]

const refuseKeptPath = (request, h) => {
  if (isKeptPath(request.path)) {
    throw Boom.notFound()
  }
  return h.continue
}

const defaultBackendRoutes = (
  defaultBackend,
  trustedHops,
  errorAssetsRouteMethods
) => {
  const upstream = { ...defaultBackend, headers: defaultBackendHeaders }
  const { payload, ...optionsForGet } = forwardingOptions(upstream, trustedHops)
  const defaultBackendRoute = (method, path) => ({
    method,
    path,
    options: {
      ...optionsForGet,
      ...(method === 'GET' ? {} : { payload }),
      pre: [{ method: refuseKeptPath }, ...optionsForGet.pre]
    },
    handler: forwardTo(upstream, (request) => request.path)
  })
  return [
    defaultBackendRoute('*', '/{path*}'),
    ...errorAssetsRouteMethods.map((method) =>
      defaultBackendRoute(method, errorAssetsFolder)
    )
  ]
}

const errorAssetsFolderNotFoundRoutes = (errorAssetsRouteMethods) =>
  errorAssetsRouteMethods.map((method) => ({
    method,
    path: errorAssetsFolder,
    handler() {
      throw Boom.notFound()
    }
  }))

const registerLocation = (server, location, trustedHops) => {
  server.route(locationRoutes(location, trustedHops))
  logger.info(
    {
      ...tenantFields({
        locationPath: location.path,
        upstream: location.service
      }),
      url: { full: location.address }
    },
    'Forwarding location to upstream'
  )
}

const registerDefaultBackend = (
  server,
  defaultBackend,
  trustedHops,
  errorAssetsRouteMethods
) => {
  server.route(
    defaultBackendRoutes(defaultBackend, trustedHops, errorAssetsRouteMethods)
  )
  logger.info(
    {
      ...tenantFields({ upstream: defaultBackend.service }),
      url: { full: defaultBackend.address }
    },
    'Forwarding unmatched paths to the default backend'
  )
}

/**
 * Forwards requests as the environment's routing config says. For each method
 * in `errorAssetsRouteMethods` it also routes the bare error-assets folder:
 * to the default backend, or to a 404 when there is none.
 *
 * @type {import('@hapi/hapi').Plugin<{ errorAssetsRouteMethods: string[] }>}
 */
export const forwarding = {
  plugin: {
    name: 'forwarding',
    async register(server, { errorAssetsRouteMethods }) {
      const environment = config.get('cdpEnvironment')
      const trustedHops = config.get('routing.trustedHops')
      const { defaultBackend, locations } = readRouting({
        configRoot: config.get('routing.configRoot'),
        environment,
        variables: process.env
      })
      await server.register(H2o2)
      server.ext('onRequest', mergeRepeatedSlashes)
      for (const location of locations) {
        registerLocation(server, location, trustedHops)
      }
      if (defaultBackend) {
        registerDefaultBackend(
          server,
          defaultBackend,
          trustedHops,
          errorAssetsRouteMethods
        )
      } else {
        server.route(errorAssetsFolderNotFoundRoutes(errorAssetsRouteMethods))
        logger.info(tenantFields({ environment }), 'No default backend')
      }
    }
  }
}
