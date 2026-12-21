import { createServer } from '../../server.js'
import { tenantFields } from './logging/log-fields.js'

async function startServer() {
  const server = await createServer()
  server.ext('onPostStop', (stoppedServer) => {
    stoppedServer.logger.info('Server stopped')
  })
  await server.start()

  server.logger.info(
    tenantFields({ port: server.info.port }),
    'Server started successfully'
  )

  return server
}

export { startServer }
