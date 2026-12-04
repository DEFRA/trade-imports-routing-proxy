import Boom from '@hapi/boom'

import { config } from '#/config/config.js'
import { getDefraIdSession } from '#/server/common/helpers/defra-id-session.js'
import { signInPath } from '#/server/routes/sign-in/paths.js'

const readMethods = new Set(['GET', 'HEAD'])

function isPublicPath(path) {
  return config
    .get('insFrontend.publicPathPrefixes')
    .some((prefix) => path.startsWith(prefix))
}

/**
 * The INS frontend URL a request is forwarded to: the same path and query on
 * the INS frontend's base URL.
 * @param {import('@hapi/hapi').Request} request
 * @returns {string} the upstream URL
 */
export function insFrontendUrlFor(request) {
  const upstream = new URL(config.get('insFrontend.url'))
  return new URL(
    `${request.url.pathname}${request.url.search}`,
    upstream
  ).toString()
}

function signInRedirectFor(request) {
  const returnPath = `${request.url.pathname}${request.url.search}`
  return `${signInPath}?redirect=${encodeURIComponent(returnPath)}`
}

function forward(h, request, accessToken) {
  delete request.headers.authorization
  return h.proxy({
    passThrough: true,
    localStatePassThrough: true,
    xforward: true,
    mapUri(proxiedRequest) {
      return {
        uri: insFrontendUrlFor(proxiedRequest),
        headers: accessToken ? { authorization: `Bearer ${accessToken}` } : {}
      }
    }
  })
}

/**
 * Forwards each request this service does not serve itself to the INS
 * frontend. Every path outside `insFrontend.publicPathPrefixes` needs a
 * signed-in Defra ID user, and is forwarded with that user's access token as
 * a Bearer token. A read without one is sent to sign in; any other request
 * is refused.
 */
export const forwardToInsFrontend = {
  plugin: {
    name: 'forward-to-ins-frontend',
    register(server) {
      server.route({
        method: '*',
        path: '/{path*}',
        options: {
          app: { forwardsToInsFrontend: true },
          payload: { output: 'stream', parse: false },
          plugins: { blankie: false }
        },
        async handler(request, h) {
          if (isPublicPath(request.path)) {
            return forward(h, request)
          }

          const session = await getDefraIdSession(request)
          if (session) {
            return forward(h, request, session.accessToken)
          }

          if (readMethods.has(request.method.toUpperCase())) {
            request.logger.info(
              { path: request.path },
              'No signed-in user, starting sign-in'
            )
            return h.redirect(signInRedirectFor(request))
          }

          request.logger.info(
            { path: request.path, method: request.method },
            'No signed-in user, refusing request'
          )
          throw Boom.unauthorized()
        }
      })
    }
  }
}
