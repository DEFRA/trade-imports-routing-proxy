import { config } from '#/config/config.js'
import {
  ecsHttpRequest,
  ecsLine,
  recordCdpCheckedLines
} from '#/test-helpers/ecs-log-lines.js'
import { startRecordingUpstream } from '#/test-helpers/recording-upstream.js'
import { createProxyRoutedBy } from '#/test-helpers/routing-proxy.js'

const INS_FRONTEND = 'trade-imports-ins-frontend'
const INS_ADMINISTRATION = 'trade-imports-ins-administration'
const BROWSER = '203.0.113.9'
const INGRESS_ADDED = '198.51.100.7'

const useProxyWithLocationOptions = (optionLines, { trustedHops } = {}) => {
  const routing = {}

  beforeAll(async () => {
    routing.insFrontend = await startRecordingUpstream()
    routing.insAdministration = await startRecordingUpstream()
    routing.proxy = await createProxyRoutedBy(
      {
        additional_locations: [
          {
            location_path: '/administration',
            location_upstream: INS_ADMINISTRATION,
            nginx_location_options: optionLines
          }
        ]
      },
      {
        trustedHops,
        upstreams: {
          [INS_FRONTEND]: routing.insFrontend.url,
          [INS_ADMINISTRATION]: routing.insAdministration.url
        }
      }
    )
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

const headersReceived = (upstream, names) =>
  Object.fromEntries(
    names.map((name) => [
      name,
      upstream.received[0].headers[name] ?? 'not sent'
    ])
  )

describe('#forwarded headers from option lines read as nginx reads them', () => {
  const routing = useProxyWithLocationOptions([
    'proxy_set_header X-Forwarded-For   $remote_addr',
    'proxy_set_header Accept-Encoding ""',
    'proxy_set_header X-Journey "import notifications"'
  ])

  test('Should set X-Forwarded-For to the client address despite the run of spaces, send no Accept-Encoding though the browser sent one, and set a quoted value whole', async () => {
    await routing.proxy.inject({
      method: 'GET',
      url: '/administration/next',
      headers: { 'accept-encoding': 'gzip, br' }
    })

    expect(
      headersReceived(routing.insAdministration, [
        'x-forwarded-for',
        'accept-encoding',
        'x-journey'
      ])
    ).toEqual({
      'x-forwarded-for': '127.0.0.1',
      'accept-encoding': 'not sent',
      'x-journey': 'import notifications'
    })
  })
})

describe('#forwarded headers behind one trusted hop', () => {
  const routing = useProxyWithLocationOptions([
    'proxy_set_header X-Forwarded-For $remote_addr',
    'proxy_set_header X-Forwarded-Proto $scheme'
  ])
  const forwardedNames = ['x-forwarded-for', 'x-forwarded-proto']

  test.each([
    ['a location', '/administration/next', 'insAdministration'],
    ['the default backend', '/auth/next', 'insFrontend']
  ])(
    "Should send %s only the ingress-added address from X-Forwarded-For and the ingress's X-Forwarded-Proto",
    async (_upstreamKind, url, upstreamKey) => {
      await routing.proxy.inject({
        method: 'GET',
        url,
        headers: {
          'x-forwarded-for': `${BROWSER}, ${INGRESS_ADDED}`,
          'x-forwarded-proto': 'https'
        }
      })

      expect(headersReceived(routing[upstreamKey], forwardedNames)).toEqual({
        'x-forwarded-for': INGRESS_ADDED,
        'x-forwarded-proto': 'https'
      })
    }
  )

  test("Should send the connection's own address and scheme when no forwarded headers came", async () => {
    await routing.proxy.inject({ method: 'GET', url: '/administration/next' })

    expect(headersReceived(routing.insAdministration, forwardedNames)).toEqual({
      'x-forwarded-for': '127.0.0.1',
      'x-forwarded-proto': 'http'
    })
  })

  test("Should pass on the browser's trace id, Origin, Sec-Fetch headers and Accept unchanged, and drop its X-Forwarded-Port and X-Forwarded-Prefix", async () => {
    const browserHeaders = {
      [config.get('tracing.header')]: 'trace-abc-123',
      origin: 'https://ins.example.gov.uk',
      'sec-fetch-site': 'same-origin',
      'sec-fetch-mode': 'navigate',
      'sec-fetch-dest': 'document',
      accept: 'text/html'
    }

    await routing.proxy.inject({
      method: 'GET',
      url: '/administration/next',
      headers: {
        ...browserHeaders,
        'x-forwarded-port': '8443',
        'x-forwarded-prefix': '/spoofed'
      }
    })

    expect(
      headersReceived(routing.insAdministration, [
        ...Object.keys(browserHeaders),
        'x-forwarded-port',
        'x-forwarded-prefix'
      ])
    ).toEqual({
      ...browserHeaders,
      'x-forwarded-port': 'not sent',
      'x-forwarded-prefix': 'not sent'
    })
  })
})

describe('#forwarded headers behind two trusted hops', () => {
  const routing = useProxyWithLocationOptions(
    [
      'proxy_set_header X-Forwarded-For $remote_addr',
      'proxy_set_header X-Forwarded-Proto $scheme'
    ],
    { trustedHops: 2 }
  )

  test('Should send the address and scheme the second hop out saw', async () => {
    await routing.proxy.inject({
      method: 'GET',
      url: '/administration/next',
      headers: {
        'x-forwarded-for': `192.0.2.1, ${BROWSER}, ${INGRESS_ADDED}`,
        'x-forwarded-proto': 'http, https'
      }
    })

    expect(
      headersReceived(routing.insAdministration, [
        'x-forwarded-for',
        'x-forwarded-proto'
      ])
    ).toEqual({ 'x-forwarded-for': BROWSER, 'x-forwarded-proto': 'http' })
  })
})

describe('#forwarded request debug line', () => {
  const originalLevel = config.get('log.level')

  describe('at debug', () => {
    beforeAll(() => {
      config.set('log.level', 'debug')
    })

    afterAll(() => {
      config.set('log.level', originalLevel)
    })

    const ecsLog = recordCdpCheckedLines()
    const routing = useProxyWithLocationOptions([
      'proxy_set_header X-Forwarded-For $remote_addr',
      'proxy_set_header X-Forwarded-Proto $scheme'
    ])

    test('Should write one line with the upstream, the forwarded scheme, that X-Forwarded-For was set and the inbound hop count, and no address', async () => {
      await routing.proxy.inject({
        method: 'GET',
        url: '/administration/next/session',
        headers: {
          'x-forwarded-for': `${BROWSER}, ${INGRESS_ADDED}`,
          'x-forwarded-proto': 'https'
        }
      })

      expect(ecsLog.linesWithMessage('Request forwarded')).toEqual([
        ecsLine({
          level: 'debug',
          message: 'Request forwarded',
          fields: {
            tenant: {
              message: `upstream ${INS_ADMINISTRATION}, forwardedProto https, forwardedForSet true, inboundForwardedForCount 2`
            },
            url: { path: '/administration/next/session' },
            http: { request: ecsHttpRequest() }
          }
        })
      ])
    })

    test('Should write the scheme http and a hop count of 0 for a request with no forwarded headers', async () => {
      await routing.proxy.inject({ method: 'GET', url: '/auth/next' })

      expect(ecsLog.linesWithMessage('Request forwarded')).toEqual([
        ecsLine({
          level: 'debug',
          message: 'Request forwarded',
          fields: {
            tenant: {
              message: `upstream ${INS_FRONTEND}, forwardedProto http, forwardedForSet true, inboundForwardedForCount 0`
            },
            url: { path: '/auth/next' },
            http: { request: ecsHttpRequest() }
          }
        })
      ])
    })
  })

  describe('at the default info level', () => {
    const ecsLog = recordCdpCheckedLines()
    const routing = useProxyWithLocationOptions([])

    test('Should write no forwarded request line', async () => {
      await routing.proxy.inject({ method: 'GET', url: '/administration/x' })

      expect({
        forwardedLines: ecsLog.linesWithMessage('Request forwarded'),
        received: routing.insAdministration.received.length
      }).toEqual({ forwardedLines: [], received: 1 })
    })
  })
})
