import { createServer } from '../../server.js'
import { config } from '#/config/config.js'
import { tenantFields } from './logging/log-fields.js'

async function startServer() {
  const server = await createServer()
  await server.start()

  server.logger.info('Server started successfully')
  server.logger.info(
    tenantFields({ port: config.get('port') }),
    'Frontend is available on localhost'
  )

  return server
}

export { startServer }
