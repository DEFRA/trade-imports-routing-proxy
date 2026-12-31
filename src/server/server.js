import path from 'path'
import hapi from '@hapi/hapi'

import { router } from './plugins/router.js'
import { config } from '#/config/config.js'
import { stopOnShutdownSignals } from './plugins/graceful-stop.js'
import { catchAll } from './common/helpers/errors.js'
import { nunjucksConfig } from '#/config/nunjucks/nunjucks.js'
import { requestTracing } from './plugins/request-tracing.js'
import { requestLogger } from './plugins/request-logger.js'
import { secureContext } from '@defra/hapi-secure-context'
import { metrics } from '@defra/cdp-metrics'

export async function createServer() {
  const server = hapi.server({
    host: config.get('host'),
    port: config.get('port'),
    routes: {
      validate: {
        options: {
          abortEarly: false
        }
      },
      files: {
        relativeTo: path.resolve(config.get('root'), '.public')
      },
      security: {
        hsts: {
          maxAge: 31536000,
          includeSubDomains: true,
          preload: false
        },
        xss: 'enabled',
        noSniff: true,
        xframe: true
      }
    },
    state: {
      strictHeader: false
    }
  })
  await server.register([
    requestLogger,
    requestTracing,
    metrics,
    secureContext,
    stopOnShutdownSignals,
    nunjucksConfig,
    router
  ])

  server.ext('onPreResponse', catchAll)

  return server
}
