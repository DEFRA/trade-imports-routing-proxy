import hapiPino from 'hapi-pino'

import { createLogger } from '#/server/common/helpers/logging/logger.js'
import { recordRequestLogFields } from '#/server/common/helpers/logging/request-log-fields.js'
import { config } from '#/config/config.js'
import { healthPath } from '#/server/routes/forwarding/kept-paths.js'

const tracingHeader = config.get('tracing.header')

const isHealthCheck = (_, request) =>
  request.method === 'get' && request.path === healthPath

const traceFieldsOf = (request) => {
  const traceId = request.headers[tracingHeader]
  return traceId ? { trace: { id: traceId } } : {}
}

const requestFields = (request) => ({
  ...traceFieldsOf(request),
  url: { path: request.path },
  http: {
    request: {
      method: request.method.toUpperCase(),
      id: request.info.id
    }
  }
})

const recordFieldsOfLoggedRequests = (server) => {
  server.ext('onRequest', (request, h) => {
    recordRequestLogFields(request.logger, requestFields(request))
    return h.continue
  })
}

export const requestLogger = {
  plugin: {
    name: 'request-logger',
    register: async (server, options) => {
      await server.register({ plugin: hapiPino, options })
      recordFieldsOfLoggedRequests(server)
    }
  },
  options: {
    instance: createLogger(),
    ignoreFunc: isHealthCheck,
    logEvents: ['response', 'request-error'],
    getChildBindings: () => ({}),
    customRequestCompleteMessage: () => 'Request completed',
    customRequestErrorMessage: () => 'Request failed'
  }
}
