import process from 'node:process'

import { startServer } from '#/server/common/helpers/start-server.js'
import { createLogger } from '#/server/common/helpers/logging/logger.js'
import { tenantFields } from '#/server/common/helpers/logging/log-fields.js'

const logStartFailureAndExit = (error) => {
  const logger = createLogger()
  logger.error(
    {
      err: error,
      ...(error.reason ? { event: { reason: error.reason } } : {}),
      ...tenantFields(error.details)
    },
    'Server failed to start'
  )
  logger.flush(() => process.exit(1))
}

process.on('unhandledRejection', (error) => {
  createLogger().error({ err: error }, 'Unhandled rejection')
  process.exitCode = 1
})

await startServer().catch(logStartFailureAndExit)
