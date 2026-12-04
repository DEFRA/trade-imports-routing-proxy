import hapiPino from 'hapi-pino'

import { loggerOptions } from './logger-options.js'
import { config } from '#/config/config.js'

const pathToIgnore = (_, request) =>
  request.path.startsWith(config.get('assetPath')) ||
  request.path === '/health' ||
  request.path === '/favicon.ico'

const requestLogger = {
  plugin: hapiPino,
  options: {
    ignoreFunc: pathToIgnore,
    ...loggerOptions
  }
}

export { requestLogger }
