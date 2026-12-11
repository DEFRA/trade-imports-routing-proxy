import hapi from '@hapi/hapi'

import { config } from '#/config/config.js'
import { createServer } from '#/server/server.js'
import { statusCodes } from '#/server/common/constants/status-codes.js'
import { isForwardedPath } from './index.js'

const insFrontendCsp = "default-src 'self'; form-action 'self'"

const startInsFrontend = async () => {
  const received = []
  const insFrontend = hapi.server({ host: '127.0.0.1', port: 0 })
  insFrontend.route({
    method: '*',
    path: '/{path*}',
    options: { payload: { parse: false } },
    handler: (request, h) => {
      received.push({
        method: request.method,
        path: request.path,
        search: request.url.search,
        cookie: request.headers.cookie,
        payload: request.payload?.toString()
      })
      return h
        .response()
        .code(statusCodes.redirectFound)
        .header('location', 'http://localhost:3004/gbn-ag/notifications/123')
        .header('content-security-policy', insFrontendCsp)
        .header('set-cookie', [
          '__Host-ins-session=sealed; Path=/; Secure; HttpOnly; SameSite=Lax',
          '__Host-ins-signin-binding=; Path=/; Secure; HttpOnly; Max-Age=0'
        ])
    }
  })
  await insFrontend.start()
  return { insFrontend, received }
}

const startProxyForwardingTo = async (internalUrl) => {
  config.set('tradeImportsInsFrontend.internalUrl', internalUrl)
  const server = await createServer()
  await server.initialize()
  return server
}

describe('#isForwardedPath', () => {
  test('Should treat /auth/next and every path under it as forwarded, and /auth/nextx, /auth/sign-in and / as not', () => {
    expect(
      [
        '/auth/next',
        '/auth/next/sign-in',
        '/auth/next/callback',
        '/auth/nextx',
        '/auth/sign-in',
        '/'
      ].map(isForwardedPath)
    ).toEqual([true, true, true, false, false, false])
  })
})

describe('#forwarding', () => {
  const originalInternalUrl = config.get('tradeImportsInsFrontend.internalUrl')

  afterAll(() => {
    config.set('tradeImportsInsFrontend.internalUrl', originalInternalUrl)
  })

  describe('with a Trade Imports INS Frontend internal URL', () => {
    let proxy
    let insFrontend
    let received

    beforeAll(async () => {
      ;({ insFrontend, received } = await startInsFrontend())
      proxy = await startProxyForwardingTo(insFrontend.info.uri)
    })

    afterAll(async () => {
      await proxy.stop({ timeout: 0 })
      await insFrontend.stop({ timeout: 0 })
    })

    beforeEach(() => {
      received.length = 0
    })

    test('Should forward a GET with its path, query and every cookie, the proxy-declared crumb included', async () => {
      await proxy.inject({
        method: 'GET',
        url: '/auth/next/callback?code=code-1&state=state-1',
        headers: {
          cookie:
            '__Host-ins-signin-binding=binding-1; crumb=ins-frontend-crumb'
        }
      })

      expect(received).toEqual([
        {
          method: 'get',
          path: '/auth/next/callback',
          search: '?code=code-1&state=state-1',
          cookie:
            '__Host-ins-signin-binding=binding-1;crumb=ins-frontend-crumb',
          payload: undefined
        }
      ])
    })

    test("Should answer with ins-frontend's status, location, cookies and content security policy", async () => {
      const response = await proxy.inject({
        method: 'GET',
        url: '/auth/next/callback?code=code-1&state=state-1'
      })

      expect({
        statusCode: response.statusCode,
        location: response.headers.location,
        setCookie: response.headers['set-cookie'],
        contentSecurityPolicy: response.headers['content-security-policy']
      }).toEqual({
        statusCode: statusCodes.redirectFound,
        location: 'http://localhost:3004/gbn-ag/notifications/123',
        setCookie: [
          '__Host-ins-session=sealed; Path=/; Secure; HttpOnly; SameSite=Lax',
          '__Host-ins-signin-binding=; Path=/; Secure; HttpOnly; Max-Age=0'
        ],
        contentSecurityPolicy: insFrontendCsp
      })
    })

    test('Should forward a POST sent with no crumb, body intact, without the proxy refusing it', async () => {
      const response = await proxy.inject({
        method: 'POST',
        url: '/auth/next/sign-in',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        payload: 'relationshipId=rel-1'
      })

      expect({
        statusCode: response.statusCode,
        received: received.map(({ method, payload }) => ({ method, payload }))
      }).toEqual({
        statusCode: statusCodes.redirectFound,
        received: [{ method: 'post', payload: 'relationshipId=rel-1' }]
      })
    })

    test('Should forward /auth/next itself', async () => {
      await proxy.inject({ method: 'GET', url: '/auth/next' })

      expect(received.map(({ path }) => path)).toEqual(['/auth/next'])
    })
  })

  describe('with a Trade Imports INS Frontend that does not answer', () => {
    let proxy

    beforeAll(async () => {
      const { insFrontend } = await startInsFrontend()
      const unansweredUrl = insFrontend.info.uri
      await insFrontend.stop({ timeout: 0 })
      proxy = await startProxyForwardingTo(unansweredUrl)
    })

    afterAll(async () => {
      await proxy.stop({ timeout: 0 })
    })

    test('Should answer 502 Bad Gateway', async () => {
      const { statusCode } = await proxy.inject({
        method: 'GET',
        url: '/auth/next/sign-in'
      })

      expect(statusCode).toBe(statusCodes.badGateway)
    })
  })

  describe('with no Trade Imports INS Frontend internal URL', () => {
    let proxy

    beforeAll(async () => {
      proxy = await startProxyForwardingTo(null)
    })

    afterAll(async () => {
      await proxy.stop({ timeout: 0 })
    })

    test('Should answer 404 Not Found on /auth/next/sign-in', async () => {
      const { statusCode } = await proxy.inject({
        method: 'GET',
        url: '/auth/next/sign-in'
      })

      expect(statusCode).toBe(statusCodes.notFound)
    })
  })
})
