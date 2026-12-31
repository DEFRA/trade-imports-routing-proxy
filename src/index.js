import process from 'node:process'
import { pino } from 'pino'
import { ecsFormat } from '@elastic/ecs-pino-format'

import { RoutingConfigError } from '#/server/routes/forwarding/routing-config-error.js'

const loadLogger = async () => {
  try {
    const { createLogger } =
      await import('#/server/common/helpers/logging/logger.js')
    return createLogger()
  } catch {
    return pino(ecsFormat())
  }
}

const startProxy = async () => {
  const { startServer } =
    await import('#/server/common/helpers/start-server.js')
  return startServer()
}

const logStartFailureAndExit = async (error) => {
  const logger = await loadLogger()
  logger.error(
    {
      err: error,
      ...(error instanceof RoutingConfigError ? error.logFields() : {})
    },
    'Server failed to start'
  )
  logger.flush(() => process.exit(1))
}

process.on('unhandledRejection', async (error) => {
  const logger = await loadLogger()
  logger.error({ err: error }, 'Unhandled rejection')
  process.exitCode = 1
})

await startProxy().catch(logStartFailureAndExit)
