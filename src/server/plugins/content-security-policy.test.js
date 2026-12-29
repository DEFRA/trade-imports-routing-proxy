import * as cheerio from 'cheerio'
import { vi } from 'vitest'

const HTML_PATH = '/test-only/html'
const CSS_PATH = '/test-only/css'

const consentToAnalyticsCookie = `trade-imports-routing-proxy_policy=${Buffer.from(
  JSON.stringify({ confirmed: true, essential: true, analytics: true })
).toString('base64')}`

const expectedPolicy = ({ scriptNonce, styleNonce }) =>
  [
    "base-uri 'self'",
    "connect-src 'self' wss data: https://www.google.com https://*.google-analytics.com https://*.analytics.google.com https://*.googletagmanager.com",
    "default-src 'self'",
    "font-src 'self' data:",
    "form-action 'self'",
    "frame-ancestors 'none'",
    'frame-src https://www.googletagmanager.com',
    "img-src 'self' data:",
    "manifest-src 'self'",
    "media-src 'self'",
    "object-src 'none'",
    `script-src 'self' 'sha256-GUQ5ad8JK5KmEWmROf3LZd9ge94daqNvd8xy9YS1iDw=' https://*.googletagmanager.com https://*.google-analytics.com 'nonce-${scriptNonce}'`,
    `style-src 'self' 'nonce-${styleNonce}'`,
    "worker-src 'self'"
  ].join(';')

const noncesIn = (policy) => ({
  scriptNonce: policy.match(/script-src [^;]* 'nonce-([0-9a-f]{32})'/)?.[1],
  styleNonce: policy.match(/style-src [^;]* 'nonce-([0-9a-f]{32})'/)?.[1]
})

describe('#contentSecurityPolicy', () => {
  let server

  beforeAll(async () => {
    vi.stubEnv('GOOGLE_TAG_MANAGER_KEY', 'GTM-TEST')
    vi.resetModules()
    const { createServer } = await import('#/server/server.js')
    server = await createServer()
    server.route([
      {
        method: 'GET',
        path: HTML_PATH,
        handler: (_request, h) => h.response('<p>page</p>').type('text/html')
      },
      {
        method: 'GET',
        path: CSS_PATH,
        handler: (_request, h) => h.response('p {}').type('text/css')
      }
    ])
    await server.initialize()
  })

  afterAll(async () => {
    await server.stop({ timeout: 0 })
    vi.unstubAllEnvs()
  })

  test('Should set the whole policy, with a script and a style nonce, on a rendered page, and give the page the script nonce', async () => {
    const response = await server.inject({
      method: 'GET',
      url: '/',
      headers: { cookie: consentToAnalyticsCookie }
    })
    const policy = response.headers['content-security-policy']
    const nonces = noncesIn(policy)
    const $ = cheerio.load(response.payload)

    expect({
      policy,
      googleTagManagerScriptNonce: $('head script[nonce]').attr('nonce')
    }).toEqual({
      policy: expectedPolicy(nonces),
      googleTagManagerScriptNonce: nonces.scriptNonce
    })
  })

  test('Should give each response its own script and style nonces', async () => {
    const policies = await Promise.all(
      [1, 2].map(async () => {
        const response = await server.inject({ method: 'GET', url: HTML_PATH })
        return response.headers['content-security-policy']
      })
    )
    const [first, second] = policies.map(noncesIn)

    expect(
      new Set([
        first.scriptNonce,
        first.styleNonce,
        second.scriptNonce,
        second.styleNonce
      ]).size
    ).toBe(4)
  })

  test('Should set the whole policy on a response with no content type yet', async () => {
    const response = await server.inject({ method: 'GET', url: '/health' })
    const policy = response.headers['content-security-policy']

    expect(policy).toBe(expectedPolicy(noncesIn(policy)))
  })

  test('Should set no policy on a response that is not HTML', async () => {
    const response = await server.inject({ method: 'GET', url: CSS_PATH })

    expect(Object.keys(response.headers)).not.toContain(
      'content-security-policy'
    )
  })

  test('Should set no policy on an OPTIONS request', async () => {
    const response = await server.inject({ method: 'OPTIONS', url: HTML_PATH })

    expect(Object.keys(response.headers)).not.toContain(
      'content-security-policy'
    )
  })
})
