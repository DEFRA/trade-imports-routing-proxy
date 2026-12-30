import { healthController } from './controller.js'
import { healthPath } from '../forwarding/kept-paths.js'

export const health = {
  plugin: {
    name: 'health',
    register(server) {
      server.route({
        method: 'GET',
        path: healthPath,
        ...healthController
      })
    }
  }
}
