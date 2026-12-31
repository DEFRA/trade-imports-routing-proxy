import { config } from '#/config/config.js'
import {
  ecsHttpRequest,
  ecsLine,
  recordCdpCheckedLines
} from '#/test-helpers/ecs-log-lines.js'
import {
  INS_ADMINISTRATION,
  INS_FRONTEND,
  useRoutedProxy
} from '#/test-helpers/routing-proxy.js'

const BROWSER_SENT = '203.0.113.9'
const INGRESS_ADDED = '198.51.100.7'

const useProxyWithLocationOptions = (optionLines, { trustedHops } = {}) =>
  useRoutedProxy({
    nginx: {
      additional_locations: [
        {
          location_path: '/administration',
          location_upstream: INS_ADMINISTRATION,
          nginx_location_options: optionLines
        }
      ]
    },
    trustedHops,
    upstreams: { [INS_FRONTEND]: {}, [INS_ADMINISTRATION]: {} }
  })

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
      headersReceived(routing.upstreams[INS_ADMINISTRATION], [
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

describe('#forwarded headers when a location sets the trace header', () => {
  const routing = useProxyWithLocationOptions([
    `proxy_set_header ${config.get('tracing.header')} ""`
  ])

  test("Should send no trace header when the location's options set it empty, though the browser sent one", async () => {
    await routing.proxy.inject({
      method: 'GET',
      url: '/administration/next',
      headers: { [config.get('tracing.header')]: 'trace-abc-123' }
    })

    expect(
      headersReceived(routing.upstreams[INS_ADMINISTRATION], [
        config.get('tracing.header')
      ])
    ).toEqual({ [config.get('tracing.header')]: 'not sent' })
  })
})

describe('#forwarded headers behind one trusted hop', () => {
  const routing = useProxyWithLocationOptions([
    'proxy_set_header X-Forwarded-For $remote_addr',
    'proxy_set_header X-Forwarded-Proto $scheme'
  ])
  const forwardedNames = ['x-forwarded-for', 'x-forwarded-proto']

  test.each([
    ['a location', '/administration/next', INS_ADMINISTRATION],
    ['the default backend', '/auth/next', INS_FRONTEND]
  ])(
    "Should send %s only the ingress-added address from X-Forwarded-For and the ingress's X-Forwarded-Proto",
    async (_upstreamKind, url, service) => {
      await routing.proxy.inject({
        method: 'GET',
        url,
        headers: {
          'x-forwarded-for': `${BROWSER_SENT}, ${INGRESS_ADDED}`,
          'x-forwarded-proto': 'https'
        }
      })

      expect(
        headersReceived(routing.upstreams[service], forwardedNames)
      ).toEqual({
        'x-forwarded-for': INGRESS_ADDED,
        'x-forwarded-proto': 'https'
      })
    }
  )

  test("Should send the connection's own address and scheme when no forwarded headers came", async () => {
    await routing.proxy.inject({ method: 'GET', url: '/administration/next' })

    expect(
      headersReceived(routing.upstreams[INS_ADMINISTRATION], forwardedNames)
    ).toEqual({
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
      headersReceived(routing.upstreams[INS_ADMINISTRATION], [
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

  test.each([
    ['a location', '/administration/next', INS_ADMINISTRATION],
    ['the default backend', '/auth/next', INS_FRONTEND]
  ])(
    "Should send %s none of the browser's Proxy-Connection, Keep-Alive, TE, Upgrade and Expect, and not its Connection, keeping X-Forwarded-For",
    async (_upstreamKind, url, service) => {
      await routing.proxy.inject({
        method: 'GET',
        url,
        headers: {
          connection: 'x-forwarded-for',
          'proxy-connection': 'keep-alive',
          'keep-alive': 'timeout=5',
          te: 'trailers',
          upgrade: 'websocket',
          expect: '100-continue'
        }
      })

      expect(
        headersReceived(routing.upstreams[service], [
          'connection',
          'proxy-connection',
          'keep-alive',
          'te',
          'upgrade',
          'expect',
          'x-forwarded-for'
        ])
      ).toEqual({
        connection: 'close',
        'proxy-connection': 'not sent',
        'keep-alive': 'not sent',
        te: 'not sent',
        upgrade: 'not sent',
        expect: 'not sent',
        'x-forwarded-for': '127.0.0.1'
      })
    }
  )
})

describe('#forwarded headers behind two trusted hops', () => {
  const routing = useProxyWithLocationOptions(
    [
      'proxy_set_header X-Forwarded-For $remote_addr',
      'proxy_set_header X-Forwarded-Proto $scheme'
    ],
    { trustedHops: 2 }
  )

  const browserSent = '192.0.2.1'
  const clientSeenByOuterHop = '203.0.113.9'
  const outerHopAddress = '198.51.100.7'

  test('Should send the client address and scheme the outermost trusted hop recorded, dropping the entry the browser sent', async () => {
    await routing.proxy.inject({
      method: 'GET',
      url: '/administration/next',
      headers: {
        'x-forwarded-for': `${browserSent}, ${clientSeenByOuterHop}, ${outerHopAddress}`,
        'x-forwarded-proto': 'http, https'
      }
    })

    expect(
      headersReceived(routing.upstreams[INS_ADMINISTRATION], [
        'x-forwarded-for',
        'x-forwarded-proto'
      ])
    ).toEqual({
      'x-forwarded-for': clientSeenByOuterHop,
      'x-forwarded-proto': 'http'
    })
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

    test('Should write one line with the upstream, the forwarded scheme, that X-Forwarded-For was set and the number of X-Forwarded-For entries it came with, and no address', async () => {
      await routing.proxy.inject({
        method: 'GET',
        url: '/administration/next/session',
        headers: {
          'x-forwarded-for': `${BROWSER_SENT}, ${INGRESS_ADDED}`,
          'x-forwarded-proto': 'https'
        }
      })

      expect(ecsLog.linesWithMessage('Forwarding request')).toEqual([
        ecsLine({
          level: 'debug',
          message: 'Forwarding request',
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

    test('Should write the scheme http and an X-Forwarded-For entry count of 0 for a request with no forwarded headers', async () => {
      await routing.proxy.inject({ method: 'GET', url: '/auth/next' })

      expect(ecsLog.linesWithMessage('Forwarding request')).toEqual([
        ecsLine({
          level: 'debug',
          message: 'Forwarding request',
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
        forwardedLines: ecsLog.linesWithMessage('Forwarding request'),
        received: routing.upstreams[INS_ADMINISTRATION].received.length
      }).toEqual({ forwardedLines: [], received: 1 })
    })
  })
})
