import { statusCodes } from '#/server/common/constants/status-codes.js'
import { ecsLine, recordCdpCheckedLines } from '#/test-helpers/ecs-log-lines.js'
import {
  startRecordingUpstream,
  unansweredAddress
} from '#/test-helpers/recording-upstream.js'
import {
  createProxyRoutedBy,
  createProxyWith
} from '#/test-helpers/routing-proxy.js'

const INS_FRONTEND = 'trade-imports-ins-frontend'
const INS_ADMINISTRATION = 'trade-imports-ins-administration'
const BROWSER_HOST = 'ins.example.gov.uk'

const forwardedHeadersOf = ({ headers }) =>
  Object.fromEntries(
    Object.entries(headers).filter(([name]) => name.startsWith('x-forwarded'))
  )

const pathsReceived = (upstream) =>
  upstream.received.map(({ path, search }) => `${path}${search}`)

const headingOf = (payload) => /<h1[^>]*>([^<]*)<\/h1>/.exec(payload)?.[1]

const answerWithRedirectAndCookies = (_request, h) =>
  h
    .response()
    .code(statusCodes.redirectFound)
    .header('location', '/auth/next/callback?state=s-1')
    .header('cache-control', 'no-store, max-age=0')
    .header('set-cookie', [
      '__Host-ins-session=sealed; Path=/; Secure; HttpOnly; SameSite=Lax',
      '__Host-ins-signin-binding=; Path=/; Secure; HttpOnly; Max-Age=0'
    ])

const useCommittedLocalRouting = () => {
  const routing = {}

  beforeAll(async () => {
    routing.insFrontend = await startRecordingUpstream({
      answer: answerWithRedirectAndCookies
    })
    routing.insAdministration = await startRecordingUpstream()
    routing.proxy = await createProxyWith({
      upstreams: {
        [INS_FRONTEND]: routing.insFrontend.url,
        [INS_ADMINISTRATION]: routing.insAdministration.url
      }
    })
  })

  afterAll(async () => {
    await routing.proxy.stop({ timeout: 0 })
    await routing.insFrontend.stop()
    await routing.insAdministration.stop()
  })

  beforeEach(() => {
    routing.insFrontend.received.length = 0
    routing.insAdministration.received.length = 0
  })

  return routing
}

describe('#forwarding with the committed local routing', () => {
  const routing = useCommittedLocalRouting()

  test.each([
    '/auth/next/sign-in?x=1',
    '/',
    '/public/a.css',
    '/administrationfoo',
    '/auth/next/',
    '/nginx-error-assets',
    '/health/detail',
    '/favicon.ico'
  ])(
    'Should forward %s to ins-frontend with its path and query unchanged',
    async (url) => {
      await routing.proxy.inject({ method: 'GET', url })

      expect({
        insFrontend: pathsReceived(routing.insFrontend),
        insAdministration: pathsReceived(routing.insAdministration)
      }).toEqual({ insFrontend: [url], insAdministration: [] })
    }
  )

  test('Should forward a POST to /health to ins-frontend, the proxy answering only GET /health', async () => {
    await routing.proxy.inject({ method: 'POST', url: '/health' })

    expect(pathsReceived(routing.insFrontend)).toEqual(['/health'])
  })

  test('Should forward a POST to /nginx-error-assets, with no trailing slash, to ins-frontend', async () => {
    await routing.proxy.inject({ method: 'POST', url: '/nginx-error-assets' })

    expect(pathsReceived(routing.insFrontend)).toEqual(['/nginx-error-assets'])
  })

  test("Should send ins-frontend the browser's Host as X-Forwarded-Host, the client's address and scheme, and no X-Forwarded-Prefix or X-Forwarded-Port though the browser sent both", async () => {
    await routing.proxy.inject({
      method: 'GET',
      url: '/auth/next/sign-in',
      headers: {
        host: BROWSER_HOST,
        'x-forwarded-prefix': '/spoofed',
        'x-forwarded-port': '8443'
      }
    })

    expect(forwardedHeadersOf(routing.insFrontend.received[0])).toEqual({
      'x-forwarded-host': BROWSER_HOST,
      'x-forwarded-for': '127.0.0.1',
      'x-forwarded-proto': 'http'
    })
  })

  test("Should send ins-frontend its own address's host as Host, not the browser's", async () => {
    await routing.proxy.inject({
      method: 'GET',
      url: '/',
      headers: { host: BROWSER_HOST }
    })

    expect(routing.insFrontend.received[0].headers.host).toBe(
      new URL(routing.insFrontend.url).host
    )
  })

  test("Should forward /administration/next/session?from=d to ins-administration as /next/session?from=d with exactly the location's forwarded headers, replacing the browser's", async () => {
    await routing.proxy.inject({
      method: 'GET',
      url: '/administration/next/session?from=d',
      headers: {
        host: BROWSER_HOST,
        'x-forwarded-prefix': '/spoofed',
        'x-forwarded-for': '203.0.113.9, 198.51.100.7',
        'x-forwarded-proto': 'https',
        'x-forwarded-host': 'evil.example',
        'x-forwarded-port': '8443'
      }
    })

    expect({
      insAdministration: pathsReceived(routing.insAdministration),
      forwarded: forwardedHeadersOf(routing.insAdministration.received[0]),
      host: routing.insAdministration.received[0].headers.host,
      insFrontend: routing.insFrontend.received
    }).toEqual({
      insAdministration: ['/next/session?from=d'],
      forwarded: {
        'x-forwarded-prefix': '/administration',
        'x-forwarded-for': '198.51.100.7',
        'x-forwarded-proto': 'https',
        'x-forwarded-host': BROWSER_HOST
      },
      host: new URL(routing.insAdministration.url).host,
      insFrontend: []
    })
  })

  test('Should forward /administration/ to ins-administration as /', async () => {
    await routing.proxy.inject({ method: 'GET', url: '/administration/' })

    expect(pathsReceived(routing.insAdministration)).toEqual(['/'])
  })

  test.each(['GET', 'POST'])(
    'Should answer %s /administration?q=1 with 301 to /administration/?q=1, reaching no upstream',
    async (method) => {
      const { statusCode, headers } = await routing.proxy.inject({
        method,
        url: '/administration?q=1'
      })

      expect({
        statusCode,
        location: headers.location,
        received: [
          ...routing.insFrontend.received,
          ...routing.insAdministration.received
        ]
      }).toEqual({
        statusCode: statusCodes.movedPermanently,
        location: '/administration/?q=1',
        received: []
      })
    }
  )

  test('Should resolve dot segments before routing, so /administration/../auth/next reaches ins-frontend as /auth/next', async () => {
    await routing.proxy.inject({
      method: 'GET',
      url: '/administration/../auth/next'
    })

    expect({
      insFrontend: pathsReceived(routing.insFrontend),
      insAdministration: pathsReceived(routing.insAdministration)
    }).toEqual({ insFrontend: ['/auth/next'], insAdministration: [] })
  })

  test('Should resolve dot segments before routing, so /auth/next/../../administration/x reaches ins-administration as /x', async () => {
    await routing.proxy.inject({
      method: 'GET',
      url: '/auth/next/../../administration/x'
    })

    expect({
      insFrontend: pathsReceived(routing.insFrontend),
      insAdministration: pathsReceived(routing.insAdministration)
    }).toEqual({ insFrontend: [], insAdministration: ['/x'] })
  })

  test.each([
    ['GET', '/upload-and-scan'],
    ['POST', '/upload-and-scan/abc-123'],
    ['GET', '/upload-and-scanner'],
    ['GET', '/problem-with-service.html'],
    ['POST', '/service-not-found.html'],
    ['GET', '/service-not-found.html/more']
  ])(
    'Should answer %s %s with the not-found page and 404, reaching no upstream',
    async (method, url) => {
      const { statusCode, payload } = await routing.proxy.inject({
        method,
        url
      })

      expect({
        statusCode,
        heading: headingOf(payload),
        received: [
          ...routing.insFrontend.received,
          ...routing.insAdministration.received
        ]
      }).toEqual({
        statusCode: statusCodes.notFound,
        heading: 'Sorry, this service is not found',
        received: []
      })
    }
  )

  test("Should forward a POST with its query and form body intact and no crumb, and answer with the upstream's status, Location, both cookies and Cache-Control, adding no security headers", async () => {
    const response = await routing.proxy.inject({
      method: 'POST',
      url: '/auth/next/sign-in?relationshipId=rel-1',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        cookie: '__Host-ins-signin-binding=binding-1; crumb=ins-frontend-crumb'
      },
      payload: 'organisation=org-1&confirm=yes'
    })

    const [received] = routing.insFrontend.received
    expect({
      received: {
        method: received.method,
        path: `${received.path}${received.search}`,
        contentType: received.headers['content-type'],
        cookie: received.headers.cookie,
        payload: received.payload
      },
      answered: {
        statusCode: response.statusCode,
        location: response.headers.location,
        setCookie: response.headers['set-cookie'],
        cacheControl: response.headers['cache-control'],
        strictTransportSecurity:
          response.headers['strict-transport-security'] ?? 'not sent',
        xFrameOptions: response.headers['x-frame-options'] ?? 'not sent'
      }
    }).toEqual({
      received: {
        method: 'post',
        path: '/auth/next/sign-in?relationshipId=rel-1',
        contentType: 'application/x-www-form-urlencoded',
        cookie: '__Host-ins-signin-binding=binding-1; crumb=ins-frontend-crumb',
        payload: 'organisation=org-1&confirm=yes'
      },
      answered: {
        statusCode: statusCodes.redirectFound,
        location: '/auth/next/callback?state=s-1',
        setCookie: [
          '__Host-ins-session=sealed; Path=/; Secure; HttpOnly; SameSite=Lax',
          '__Host-ins-signin-binding=; Path=/; Secure; HttpOnly; Max-Age=0'
        ],
        cacheControl: 'no-store, max-age=0',
        strictTransportSecurity: 'not sent',
        xFrameOptions: 'not sent'
      }
    })
  })
})

describe('#forwarding with more locations in the file', () => {
  const upstreams = {}
  let proxy

  beforeAll(async () => {
    for (const service of [INS_FRONTEND, 'parent-service', 'child-service']) {
      upstreams[service] = await startRecordingUpstream()
    }
    proxy = await createProxyRoutedBy(
      {
        additional_locations: [
          { location_path: '/journey', location_upstream: 'parent-service' },
          {
            location_path: '/journey/admin',
            location_upstream: 'child-service'
          }
        ]
      },
      {
        upstreams: Object.fromEntries(
          Object.entries(upstreams).map(([service, { url }]) => [service, url])
        )
      }
    )
  })

  afterAll(async () => {
    await proxy.stop({ timeout: 0 })
    for (const upstream of Object.values(upstreams)) {
      await upstream.stop()
    }
  })

  test('Should route each location in the file to its upstream, the nested location winning over its parent, and the rest to the default backend', async () => {
    for (const url of ['/journey/start', '/journey/admin/users', '/other']) {
      await proxy.inject({ method: 'GET', url })
    }

    expect(
      Object.fromEntries(
        Object.entries(upstreams).map(([service, upstream]) => [
          service,
          pathsReceived(upstream)
        ])
      )
    ).toEqual({
      [INS_FRONTEND]: ['/other'],
      'parent-service': ['/start'],
      'child-service': ['/users']
    })
  })
})

describe('#forwarding with no default backend', () => {
  let insAdministration
  let proxy

  beforeAll(async () => {
    insAdministration = await startRecordingUpstream()
    proxy = await createProxyRoutedBy(
      {
        no_default_backend: true,
        additional_locations: [
          {
            location_path: '/administration',
            location_upstream: INS_ADMINISTRATION
          }
        ]
      },
      { upstreams: { [INS_ADMINISTRATION]: insAdministration.url } }
    )
  })

  afterAll(async () => {
    await proxy.stop({ timeout: 0 })
    await insAdministration.stop()
  })

  test.each([
    ['GET', '/auth/next/sign-in'],
    ['GET', '/nginx-error-assets'],
    ['POST', '/nginx-error-assets']
  ])(
    'Should answer %s %s, which no location matches, with the not-found page and 404, reaching no upstream',
    async (method, url) => {
      const { statusCode, payload } = await proxy.inject({ method, url })

      expect({
        statusCode,
        heading: headingOf(payload),
        received: insAdministration.received
      }).toEqual({
        statusCode: statusCodes.notFound,
        heading: 'Sorry, this service is not found',
        received: []
      })
    }
  )

  test('Should still forward a location', async () => {
    await proxy.inject({ method: 'GET', url: '/administration/next' })

    expect(pathsReceived(insAdministration)).toEqual(['/next'])
  })
})

describe('#forwarding to an upstream that fails', () => {
  let slowAdministration
  let proxy

  beforeAll(async () => {
    slowAdministration = await startRecordingUpstream({
      answer: async (_request, h) => {
        await new Promise((resolve) => setTimeout(resolve, 500))
        return h.response('late')
      }
    })
    proxy = await createProxyRoutedBy(
      {
        additional_locations: [
          {
            location_path: '/administration',
            location_upstream: INS_ADMINISTRATION,
            nginx_location_options: ['proxy_read_timeout 100ms']
          }
        ]
      },
      {
        upstreams: {
          [INS_FRONTEND]: await unansweredAddress(),
          [INS_ADMINISTRATION]: slowAdministration.url
        }
      }
    )
  })

  afterAll(async () => {
    await proxy.stop({ timeout: 0 })
    await slowAdministration.stop()
  })

  test('Should answer an upstream that does not answer with the problem page and 502', async () => {
    const { statusCode, payload } = await proxy.inject({
      method: 'GET',
      url: '/auth/next/sign-in'
    })

    expect({ statusCode, heading: headingOf(payload) }).toEqual({
      statusCode: statusCodes.badGateway,
      heading: 'Sorry, there is a problem with the service'
    })
  })

  test('Should answer an upstream slower than its proxy_read_timeout with the problem page and 504', async () => {
    const { statusCode, payload } = await proxy.inject({
      method: 'GET',
      url: '/administration/next/session'
    })

    expect({ statusCode, heading: headingOf(payload) }).toEqual({
      statusCode: statusCodes.gatewayTimeout,
      heading: 'Sorry, there is a problem with the service'
    })
  })
})

describe('#forwarding start-up log', () => {
  const ecsLog = recordCdpCheckedLines()

  test('Should log each location with its path and upstream, and the default backend, each with its address in url.full', async () => {
    const proxy = await createProxyWith({
      upstreams: {
        [INS_FRONTEND]: 'http://ins-frontend:3002/',
        [INS_ADMINISTRATION]: 'http://ins-administration:3005'
      }
    })
    await proxy.stop({ timeout: 0 })

    expect([
      ...ecsLog.linesWithMessage('Forwarding location to upstream'),
      ...ecsLog.linesWithMessage(
        'Forwarding unmatched paths to the default backend'
      )
    ]).toEqual([
      ecsLine({
        level: 'info',
        message: 'Forwarding location to upstream',
        fields: {
          tenant: {
            message: `locationPath /administration, upstream ${INS_ADMINISTRATION}`
          },
          url: { full: 'http://ins-administration:3005' }
        }
      }),
      ecsLine({
        level: 'info',
        message: 'Forwarding unmatched paths to the default backend',
        fields: {
          tenant: { message: `upstream ${INS_FRONTEND}` },
          url: { full: 'http://ins-frontend:3002' }
        }
      })
    ])
  })

  test('Should log once that there is no default backend, naming the environment', async () => {
    const proxy = await createProxyWith({ environment: 'prod' })
    await proxy.stop({ timeout: 0 })

    expect(ecsLog.linesWithMessage('No default backend')).toEqual([
      ecsLine({
        level: 'info',
        message: 'No default backend',
        fields: { tenant: { message: 'environment prod' } }
      })
    ])
  })
})
