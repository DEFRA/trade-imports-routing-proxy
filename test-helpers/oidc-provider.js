import { generateKeyPairSync } from 'node:crypto'
import { createServer } from 'node:http'
import Jwt from '@hapi/jwt'

import { config } from '#/config/config.js'

const signingKeyId = 'test-signing-key'

export const discoveryUrl = config.get('defraId.oidcDiscoveryUrl')
const providerOrigin = new URL(discoveryUrl).origin

export const discoveryDocument = {
  issuer: `${providerOrigin}/issuer/v2.0/`,
  authorization_endpoint: `${providerOrigin}/oauth2/v2.0/authorize`,
  token_endpoint: `${providerOrigin}/oauth2/v2.0/token`,
  jwks_uri: `${providerOrigin}/discovery/v2.0/keys`
}

const signingKeys = generateKeyPairSync('rsa', { modulusLength: 2048 })

export function generateUnpublishedKey() {
  return generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey
}

export function signToken(
  claims,
  {
    privateKey = signingKeys.privateKey,
    kid = signingKeyId,
    ttlSec = 3600
  } = {}
) {
  return Jwt.token.generate(
    { iss: discoveryDocument.issuer, ...claims },
    {
      key: privateKey.export({ type: 'pkcs8', format: 'pem' }),
      algorithm: 'RS256'
    },
    { header: { kid }, ttlSec }
  )
}

const publishedKeys = {
  keys: [
    {
      ...signingKeys.publicKey.export({ format: 'jwk' }),
      kid: signingKeyId,
      use: 'sig'
    }
  ]
}

/**
 * Answers fetch calls for the discovery document and published keys. With a
 * refreshResponse, also answers the token endpoint: with that body, or with
 * 400 when it is null.
 */
export function serveOidcProvider(
  discovery = discoveryDocument,
  { refreshResponse } = {}
) {
  global.fetch.mockResponse((request) => {
    if (
      refreshResponse !== undefined &&
      request.url === discoveryDocument.token_endpoint
    ) {
      return refreshResponse === null
        ? { status: 400, body: '{"error":"invalid_grant"}' }
        : JSON.stringify(refreshResponse)
    }
    if (request.url === discoveryUrl) {
      return JSON.stringify(discovery)
    }
    if (request.url === discoveryDocument.jwks_uri) {
      return JSON.stringify(publishedKeys)
    }
    return { status: 404, body: '' }
  })
}

export async function startTokenEndpoint(tokenResponse) {
  const tokenServer = createServer((_request, response) => {
    response.writeHead(200, { 'content-type': 'application/json' })
    response.end(JSON.stringify(tokenResponse))
  })
  await new Promise((resolve) => tokenServer.listen(0, '127.0.0.1', resolve))

  return {
    url: `http://127.0.0.1:${tokenServer.address().port}/oauth2/v2.0/token`,
    stop: () => new Promise((resolve) => tokenServer.close(resolve))
  }
}
