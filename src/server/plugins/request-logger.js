import hapiPino from 'hapi-pino'

import { createLogger } from '#/server/common/helpers/logging/logger.js'
import { recordRequestLogFields } from '#/server/common/helpers/logging/request-log-fields.js'

const pathToIgnore = (_, request) =>
  request.path.startsWith('/public') ||
  request.path === '/health' ||
  request.path === '/favicon.ico'

const requestFields = (request) => ({
  url: { path: request.path },
  http: {
    request: {
      method: request.method.toUpperCase(),
      id: request.info.id
    }
  }
})

const recordFieldsOfLoggedRequests = (server, options) => {
  server.ext('onRequest', (request, h) => {
    if (!options.ignoreFunc(options, request)) {
      recordRequestLogFields(request.logger, requestFields(request))
    }
    return h.continue
  })
}

export const requestLogger = {
  plugin: {
    name: 'request-logger',
    register: async (server, options) => {
      await server.register({ plugin: hapiPino, options })
      recordFieldsOfLoggedRequests(server, options)
    }
  },
  options: {
    instance: createLogger(),
    ignoreFunc: pathToIgnore,
    logEvents: ['response', 'request-error'],
    getChildBindings: () => ({}),
    customRequestCompleteMessage: () => 'Request completed',
    customRequestErrorMessage: () => 'Request failed'
  }
}
