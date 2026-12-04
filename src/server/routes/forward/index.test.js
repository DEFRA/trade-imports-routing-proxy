import { createServer as createHttpServer } from 'node:http'

import { createServer } from '#/server/server.js'
import { config } from '#/config/config.js'
import { statusCodes } from '#/server/common/constants/status-codes.js'
import {
  discoveryDocument,
  discoveryUrl,
  serveOidcProvider,
  signToken
} from '#/test-helpers/oidc-provider.js'

const idTokenClaims = { sessionId: 'session-1', contactId: 2100010101 }

async function startInsFrontend() {
  const received = []
  const insFrontend = createHttpServer((request, response) => {
    let body = ''
    request.on('data', (chunk) => {
      body += chunk
    })
    request.on('end', () => {
      received.push({
        method: request.method,
        url: request.url,
        headers: request.headers,
        body
      })
      response.writeHead(200, {
        'content-type': 'text/plain',
        'set-cookie': 'ins-session=upstream-1; Path=/; HttpOnly'
      })
      response.end('from the INS frontend')
    })
  })
  await new Promise((resolve) => insFrontend.listen(0, '127.0.0.1', resolve))
  return {
    url: `http://127.0.0.1:${insFrontend.address().port}`,
    received,
    stop: () => new Promise((resolve) => insFrontend.close(resolve))
  }
}

function cookieHeaderFrom(response) {
  return response.headers['set-cookie']
    .map((cookie) => cookie.split(';')[0])
    .join('; ')
}

async function signIn(server, { accessToken, refreshToken }) {
  const callback = await server.inject({
    method: 'GET',
    url: '/auth/sign-in-oidc',
    auth: {
      strategy: 'defra-id',
      credentials: {
        token: accessToken,
        refreshToken,
        profile: {
          idToken: signToken(idTokenClaims),
          expiresIn: 3600,
          scope: 'openid offline_access',
          refreshTokenReturned: Boolean(refreshToken)
        }
      }
    }
  })
  return cookieHeaderFrom(callback)
}

describe('Forwarding to the INS frontend', () => {
  let insFrontend
  let server
  const originalUrl = config.get('insFrontend.url')

  beforeAll(async () => {
    insFrontend = await startInsFrontend()
    config.set('insFrontend.url', insFrontend.url)
    server = await createServer()
    await server.initialize()
  })

  afterAll(async () => {
    await server.stop({ timeout: 0 })
    await insFrontend.stop()
    config.set('insFrontend.url', originalUrl)
  })

  beforeEach(() => {
    insFrontend.received.length = 0
  })

  test('A page read with no signed-in user is sent to sign in, with the page as the return path', async () => {
    const response = await server.inject({
      method: 'GET',
      url: '/address-book?page=2'
    })

    expect(response.statusCode).toBe(statusCodes.redirectFound)
    expect(response.headers.location).toBe(
      `/auth/sign-in?redirect=${encodeURIComponent('/address-book?page=2')}`
    )
    expect(insFrontend.received).toHaveLength(0)
  })

  test('A form post with no signed-in user is refused and not forwarded', async () => {
    const response = await server.inject({
      method: 'POST',
      url: '/address-book/add',
      payload: { name: 'A' }
    })

    expect(response.statusCode).toBe(statusCodes.unauthorized)
    expect(insFrontend.received).toHaveLength(0)
  })

  test('A static asset is forwarded with no signed-in user and no Authorization header, even when the browser sends one', async () => {
    const response = await server.inject({
      method: 'GET',
      url: '/public/application.css',
      headers: { authorization: 'Bearer forged' }
    })

    expect(response.statusCode).toBe(statusCodes.ok)
    expect(response.payload).toBe('from the INS frontend')
    expect(insFrontend.received[0].url).toBe('/public/application.css')
    expect(insFrontend.received[0].headers.authorization).toBeUndefined()
  })

  test("A signed-in user's request is forwarded with the same path, query, body and cookies, and the Defra ID access token as a Bearer token", async () => {
    const accessToken = signToken(idTokenClaims)
    const cookie = await signIn(server, { accessToken })

    const response = await server.inject({
      method: 'POST',
      url: '/address-book/add?step=1',
      headers: {
        cookie: `${cookie}; crumb=crumb-1`,
        'content-type': 'application/x-www-form-urlencoded'
      },
      payload: 'name=A&crumb=crumb-1'
    })

    const [forwarded] = insFrontend.received
    expect(response.statusCode).toBe(statusCodes.ok)
    expect(forwarded.method).toBe('POST')
    expect(forwarded.url).toBe('/address-book/add?step=1')
    expect(forwarded.body).toBe('name=A&crumb=crumb-1')
    expect(forwarded.headers.authorization).toBe(`Bearer ${accessToken}`)
    expect(forwarded.headers.cookie).toContain('crumb=crumb-1')
  })

  test('An access token inside the refresh window is refreshed before forwarding, and the new token is kept for the next request', async () => {
    const refreshedToken = signToken({ ...idTokenClaims, refreshed: true })
    serveOidcProvider(discoveryDocument, {
      refreshResponse: {
        access_token: refreshedToken,
        refresh_token: 'refresh-token-2',
        expires_in: 3600
      }
    })
    global.fetch.mockClear()
    const cookie = await signIn(server, {
      accessToken: signToken(idTokenClaims, { ttlSec: 30 }),
      refreshToken: 'refresh-token-1'
    })

    const first = await server.inject({
      method: 'GET',
      url: '/dashboard',
      headers: { cookie }
    })
    await server.inject({
      method: 'GET',
      url: '/dashboard',
      headers: { cookie }
    })

    const tokenRequests = global.fetch
      .requests()
      .filter((request) => request.url === discoveryDocument.token_endpoint)
    const refreshForm = new URLSearchParams(await tokenRequests[0].text())
    expect(first.statusCode).toBe(statusCodes.ok)
    expect(tokenRequests).toHaveLength(1)
    expect(refreshForm.get('grant_type')).toBe('refresh_token')
    expect(refreshForm.get('refresh_token')).toBe('refresh-token-1')
    expect(insFrontend.received.map((r) => r.headers.authorization)).toEqual([
      `Bearer ${refreshedToken}`,
      `Bearer ${refreshedToken}`
    ])
  })

  test("A forwarded response carries the INS frontend's cookies and no crumb cookie of the proxy's own", async () => {
    const cookie = await signIn(server, {
      accessToken: signToken(idTokenClaims)
    })

    const response = await server.inject({
      method: 'GET',
      url: '/dashboard',
      headers: { cookie: `${cookie}; crumb=crumb-1` }
    })

    const setCookieNames = [response.headers['set-cookie']]
      .flat()
      .map((setCookie) => setCookie.split('=')[0])
    expect(setCookieNames).toContain('ins-session')
    expect(setCookieNames).not.toContain('crumb')
    expect(insFrontend.received[0].headers.cookie).toContain('crumb=crumb-1')
  })

  test('A refresh the identity provider refuses signs the user out and sends them to sign in', async () => {
    serveOidcProvider(discoveryDocument, { refreshResponse: null })
    const cookie = await signIn(server, {
      accessToken: signToken(idTokenClaims, { ttlSec: 30 }),
      refreshToken: 'refresh-token-1'
    })

    const response = await server.inject({
      method: 'GET',
      url: '/dashboard',
      headers: { cookie }
    })

    expect(response.statusCode).toBe(statusCodes.redirectFound)
    expect(response.headers.location).toBe(
      `/auth/sign-in?redirect=${encodeURIComponent('/dashboard')}`
    )
    expect(insFrontend.received).toHaveLength(0)
  })

  test('An expiring access token with no refresh token signs the user out and sends them to sign in', async () => {
    const cookie = await signIn(server, {
      accessToken: signToken(idTokenClaims, { ttlSec: 30 })
    })

    const response = await server.inject({
      method: 'GET',
      url: '/dashboard',
      headers: { cookie }
    })

    expect(response.headers.location).toBe(
      `/auth/sign-in?redirect=${encodeURIComponent('/dashboard')}`
    )
    expect(insFrontend.received).toHaveLength(0)
  })

  test('Signing out ends the session at the proxy and sends the user to the Defra ID sign-out page', async () => {
    const cookie = await signIn(server, {
      accessToken: signToken(idTokenClaims)
    })

    const signOut = await server.inject({
      method: 'GET',
      url: '/auth/sign-out',
      headers: { cookie }
    })
    const afterSignOut = await server.inject({
      method: 'GET',
      url: '/dashboard',
      headers: { cookie }
    })

    const signOutUrl = new URL(signOut.headers.location)
    expect(signOut.statusCode).toBe(statusCodes.redirectFound)
    expect(signOutUrl.pathname).toBe(
      new URL(discoveryUrl).pathname.replace(
        '/.well-known/openid-configuration',
        '/signout'
      )
    )
    expect(signOutUrl.searchParams.get('post_logout_redirect_uri')).toBe(
      config.get('defraId.signOutRedirectUrl')
    )
    expect(afterSignOut.statusCode).toBe(statusCodes.redirectFound)
    expect(insFrontend.received).toHaveLength(0)
  })
})
