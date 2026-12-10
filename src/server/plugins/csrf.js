import Crumb from '@hapi/crumb'
import { config } from '#/config/config.js'
import { isForwardedPath } from '#/server/routes/forwarding/index.js'

export const csrf = {
  plugin: Crumb,
  options: {
    skip: (request) => isForwardedPath(request.path),
    cookieOptions: {
      isSecure: config.get('isProduction')
    }
  }
}
