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

const errorAssetsFolderMethods = ['GET', '*']

const defaultBackendRoutes = (defaultBackend, trustedHops) => {
  const upstream = { ...defaultBackend, headers: defaultBackendHeaders }
  const { payload, ...optionsForGet } = forwardingOptions(upstream, trustedHops)
  const routeTo = (method, path) => ({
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
    routeTo('*', '/{path*}'),
    ...errorAssetsFolderMethods.map((method) =>
      routeTo(method, errorAssetsFolder)
    )
  ]
}

const errorAssetsFolderNotFoundRoutes = () =>
  errorAssetsFolderMethods.map((method) => ({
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

const registerDefaultBackend = (server, defaultBackend, trustedHops) => {
  server.route(defaultBackendRoutes(defaultBackend, trustedHops))
  logger.info(
    {
      ...tenantFields({ upstream: defaultBackend.service }),
      url: { full: defaultBackend.address }
    },
    'Forwarding unmatched paths to the default backend'
  )
}

export const forwarding = {
  plugin: {
    name: 'forwarding',
    async register(server) {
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
        registerDefaultBackend(server, defaultBackend, trustedHops)
      } else {
        server.route(errorAssetsFolderNotFoundRoutes())
        logger.info(tenantFields({ environment }), 'No default backend')
      }
    }
  }
}
