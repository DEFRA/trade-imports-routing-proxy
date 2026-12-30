import hapi from '@hapi/hapi'

import { config } from '#/config/config.js'
import { createServer } from '#/server/server.js'
import { statusCodes } from '#/server/common/constants/status-codes.js'
import { ecsLine, recordCdpCheckedLines } from '#/test-helpers/ecs-log-lines.js'
import { listenAsRecordingProxy } from '#/test-helpers/recording-proxy.js'
import {
  startServiceProcess,
  stopServiceProcess
} from '#/test-helpers/service-process.js'
import { isForwardedPath } from './index.js'

const upstreamCsp = "default-src 'self'; form-action 'self'"

const startUpstream = async () => {
  const received = []
  const upstream = hapi.server({ host: '127.0.0.1', port: 0 })
  upstream.route({
    method: '*',
    path: '/{path*}',
    options: { payload: { parse: false } },
    handler: (request, h) => {
      received.push({
        method: request.method,
        path: request.path,
        search: request.url.search,
        cookie: request.headers.cookie,
        forwardedPrefix: request.headers['x-forwarded-prefix'],
        payload: request.payload?.toString()
      })
      return h
        .response()
        .code(statusCodes.redirectFound)
        .header('location', 'http://localhost:3004/gbn-ag/notifications/123')
        .header('content-security-policy', upstreamCsp)
        .header('set-cookie', [
          '__Host-ins-session=sealed; Path=/; Secure; HttpOnly; SameSite=Lax',
          '__Host-ins-signin-binding=; Path=/; Secure; HttpOnly; Max-Age=0'
        ])
    }
  })
  await upstream.start()
  return { upstream, received }
}

const startProxyForwardingTo = async ({
  insFrontendUrl = null,
  insAdministrationUrl = null
}) => {
  config.set('tradeImportsInsFrontend.internalUrl', insFrontendUrl)
  config.set('tradeImportsInsAdministration.internalUrl', insAdministrationUrl)
  const server = await createServer()
  await server.initialize()
  return server
}

const useProxyForwardingToAnUpstreamAs = (internalUrlOption) => {
  const forwarding = {}

  beforeAll(async () => {
    const { upstream, received } = await startUpstream()
    forwarding.upstream = upstream
    forwarding.received = received
    forwarding.proxy = await startProxyForwardingTo({
      [internalUrlOption]: upstream.info.uri
    })
  })

  afterAll(async () => {
    await forwarding.proxy.stop({ timeout: 0 })
    await forwarding.upstream.stop({ timeout: 0 })
  })

  beforeEach(() => {
    forwarding.received.length = 0
  })

  return forwarding
}

const statusCodesFor = async (proxy, urls) => {
  const statusCodesAnswered = []
  for (const url of urls) {
    const { statusCode } = await proxy.inject({ method: 'GET', url })
    statusCodesAnswered.push(statusCode)
  }
  return statusCodesAnswered
}

describe('#isForwardedPath', () => {
  test('Should treat /auth/next, /administration/next and every path under them as forwarded, and their neighbours as not', () => {
    expect(
      [
        '/auth/next',
        '/auth/next/sign-in',
        '/auth/next/callback',
        '/administration/next',
        '/administration/next/session',
        '/auth/nextx',
        '/auth/sign-in',
        '/administration',
        '/administration/nextx',
        '/'
      ].map(isForwardedPath)
    ).toEqual([true, true, true, true, true, false, false, false, false, false])
  })
})

describe('#forwarding', () => {
  const originalInsFrontendUrl = config.get(
    'tradeImportsInsFrontend.internalUrl'
  )
  const originalInsAdministrationUrl = config.get(
    'tradeImportsInsAdministration.internalUrl'
  )

  afterAll(() => {
    config.set('tradeImportsInsFrontend.internalUrl', originalInsFrontendUrl)
    config.set(
      'tradeImportsInsAdministration.internalUrl',
      originalInsAdministrationUrl
    )
  })

  describe('with a Trade Imports INS Frontend internal URL', () => {
    const forwarding = useProxyForwardingToAnUpstreamAs('insFrontendUrl')

    test('Should forward a GET with its path, query and every cookie, the proxy-declared crumb included, and no forwarded prefix', async () => {
      await forwarding.proxy.inject({
        method: 'GET',
        url: '/auth/next/callback?code=code-1&state=state-1',
        headers: {
          cookie:
            '__Host-ins-signin-binding=binding-1; crumb=ins-frontend-crumb'
        }
      })

      expect(forwarding.received).toEqual([
        {
          method: 'get',
          path: '/auth/next/callback',
          search: '?code=code-1&state=state-1',
          cookie:
            '__Host-ins-signin-binding=binding-1;crumb=ins-frontend-crumb',
          forwardedPrefix: undefined,
          payload: undefined
        }
      ])
    })

    test("Should answer with ins-frontend's status, location, cookies and content security policy", async () => {
      const response = await forwarding.proxy.inject({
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
        contentSecurityPolicy: upstreamCsp
      })
    })

    test('Should forward a POST sent with no crumb, body intact, without the proxy refusing it', async () => {
      const response = await forwarding.proxy.inject({
        method: 'POST',
        url: '/auth/next/sign-in',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        payload: 'relationshipId=rel-1'
      })

      expect({
        statusCode: response.statusCode,
        received: forwarding.received.map(({ method, payload }) => ({
          method,
          payload
        }))
      }).toEqual({
        statusCode: statusCodes.redirectFound,
        received: [{ method: 'post', payload: 'relationshipId=rel-1' }]
      })
    })

    test('Should forward /auth/next itself', async () => {
      await forwarding.proxy.inject({ method: 'GET', url: '/auth/next' })

      expect(forwarding.received.map(({ path }) => path)).toEqual([
        '/auth/next'
      ])
    })

    test('Should answer 404 Not Found on /administration/next/session, with no Trade Imports INS Administration internal URL', async () => {
      const { statusCode } = await forwarding.proxy.inject({
        method: 'GET',
        url: '/administration/next/session'
      })

      expect({ statusCode, received: forwarding.received }).toEqual({
        statusCode: statusCodes.notFound,
        received: []
      })
    })
  })

  describe('with a Trade Imports INS Administration internal URL', () => {
    const forwarding = useProxyForwardingToAnUpstreamAs('insAdministrationUrl')

    test('Should forward a GET without the /administration prefix, with its query, every cookie and the prefix in X-Forwarded-Prefix', async () => {
      await forwarding.proxy.inject({
        method: 'GET',
        url: '/administration/next/session?from=dashboard',
        headers: { cookie: '__Host-ins-session=sealed-1; crumb=admin-crumb' }
      })

      expect(forwarding.received).toEqual([
        {
          method: 'get',
          path: '/next/session',
          search: '?from=dashboard',
          cookie: '__Host-ins-session=sealed-1;crumb=admin-crumb',
          forwardedPrefix: '/administration',
          payload: undefined
        }
      ])
    })

    test('Should forward /administration/next itself as /next', async () => {
      await forwarding.proxy.inject({
        method: 'GET',
        url: '/administration/next'
      })

      expect(forwarding.received.map(({ path }) => path)).toEqual(['/next'])
    })

    test("Should answer with ins-administration's status, location and cookies", async () => {
      const response = await forwarding.proxy.inject({
        method: 'GET',
        url: '/administration/next/session'
      })

      expect({
        statusCode: response.statusCode,
        location: response.headers.location,
        setCookie: response.headers['set-cookie']
      }).toEqual({
        statusCode: statusCodes.redirectFound,
        location: 'http://localhost:3004/gbn-ag/notifications/123',
        setCookie: [
          '__Host-ins-session=sealed; Path=/; Secure; HttpOnly; SameSite=Lax',
          '__Host-ins-signin-binding=; Path=/; Secure; HttpOnly; Max-Age=0'
        ]
      })
    })

    test('Should answer 404 Not Found on /administration and /auth/next/sign-in, forwarding neither', async () => {
      const statusCodesAnswered = await statusCodesFor(forwarding.proxy, [
        '/administration',
        '/auth/next/sign-in'
      ])

      expect({ statusCodesAnswered, received: forwarding.received }).toEqual({
        statusCodesAnswered: [statusCodes.notFound, statusCodes.notFound],
        received: []
      })
    })
  })

  describe('with a Trade Imports INS Frontend that does not answer', () => {
    let proxy

    beforeAll(async () => {
      const { upstream } = await startUpstream()
      const unansweredUrl = upstream.info.uri
      await upstream.stop({ timeout: 0 })
      proxy = await startProxyForwardingTo({ insFrontendUrl: unansweredUrl })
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

  describe('in a process started with Node told to use every proxy environment variable', () => {
    const forwarding = {}

    beforeAll(async () => {
      const { proxy, proxyUrl, requestLines } = await listenAsRecordingProxy()
      const { upstream, received } = await startUpstream()
      const { service, url } = await startServiceProcess({
        NODE_USE_ENV_PROXY: '1',
        HTTP_PROXY: proxyUrl,
        HTTPS_PROXY: proxyUrl,
        http_proxy: proxyUrl,
        https_proxy: proxyUrl,
        NO_PROXY: '',
        no_proxy: '',
        TRADE_IMPORTS_INS_FRONTEND_INTERNAL_URL: upstream.info.uri
      })
      Object.assign(forwarding, {
        outboundProxy: proxy,
        outboundProxyRequestLines: requestLines,
        upstream,
        received,
        service,
        url
      })
    }, 30_000)

    afterAll(async () => {
      await stopServiceProcess(forwarding.service)
      await forwarding.upstream.stop({ timeout: 0 })
      await new Promise((resolve) => forwarding.outboundProxy.close(resolve))
    })

    test('Should forward straight to the internal URL, with nothing sent through the proxy', async () => {
      const response = await fetch(`${forwarding.url}/auth/next/sign-in`, {
        redirect: 'manual'
      })

      expect({
        statusCode: response.status,
        upstreamPaths: forwarding.received.map(({ path }) => path),
        proxyRequestLines: forwarding.outboundProxyRequestLines
      }).toEqual({
        statusCode: statusCodes.redirectFound,
        upstreamPaths: ['/auth/next/sign-in'],
        proxyRequestLines: []
      })
    })
  })

  describe('with no internal URLs', () => {
    let proxy

    beforeAll(async () => {
      proxy = await startProxyForwardingTo({})
    })

    afterAll(async () => {
      await proxy.stop({ timeout: 0 })
    })

    test('Should answer 404 Not Found on /auth/next/sign-in and /administration/next/session', async () => {
      const statusCodesAnswered = await statusCodesFor(proxy, [
        '/auth/next/sign-in',
        '/administration/next/session'
      ])

      expect(statusCodesAnswered).toEqual([
        statusCodes.notFound,
        statusCodes.notFound
      ])
    })
  })

  describe('when the forwarding is logged', () => {
    const ecsLog = recordCdpCheckedLines()

    test('Should log each upstream forwarded with its URL in url.full, and each not forwarded, with the upstream and path in tenant.message', async () => {
      const proxy = await startProxyForwardingTo({
        insFrontendUrl: 'http://ins-frontend:3000/'
      })
      await proxy.stop({ timeout: 0 })

      expect([
        ...ecsLog.linesWithMessage('Forwarding path to upstream'),
        ...ecsLog.linesWithMessage(
          'Upstream internal URL not set, path not forwarded'
        )
      ]).toEqual([
        ecsLine({
          level: 'info',
          message: 'Forwarding path to upstream',
          fields: {
            tenant: {
              message:
                'upstream Trade Imports INS Frontend, forwardedPath /auth/next'
            },
            url: { full: 'http://ins-frontend:3000' }
          }
        }),
        ecsLine({
          level: 'info',
          message: 'Upstream internal URL not set, path not forwarded',
          fields: {
            tenant: {
              message:
                'upstream Trade Imports INS Administration, forwardedPath /administration/next'
            }
          }
        })
      ])
    })
  })
})
