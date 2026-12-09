import { pino } from 'pino'

import {
  logDestination,
  loggerOptions
} from '#/server/plugins/logger-options.js'

const logger = pino(loggerOptions, logDestination)

function createLogger() {
  return logger
}

export { createLogger }
