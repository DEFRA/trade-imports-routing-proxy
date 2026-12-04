import Jwt from '@hapi/jwt'

import { config } from '#/config/config.js'
import { refreshTokens } from '#/server/common/helpers/oidc-provider.js'

const sessionKey = 'defraIdSession'
const msPerSecond = 1000

function expiresAtMsOf(accessToken, expiresInSeconds) {
  const { exp } = Jwt.token.decode(accessToken).decoded.payload
  if (exp !== undefined) {
    return exp * msPerSecond
  }
  return Date.now() + expiresInSeconds * msPerSecond
}

/**
 * Keeps the signed-in user's Defra ID tokens in the server-side session.
 * @param {import('@hapi/hapi').Request} request
 * @param {object} tokens
 * @param {string} tokens.accessToken
 * @param {string} [tokens.refreshToken]
 * @param {string} tokens.idToken
 * @param {number} tokens.expiresIn seconds, used when the access token has no exp
 * @param {string|number} tokens.contactId
 */
export function saveDefraIdSession(
  request,
  { accessToken, refreshToken, idToken, expiresIn, contactId }
) {
  request.yar.set(sessionKey, {
    accessToken,
    refreshToken,
    idToken,
    contactId,
    expiresAtMs: expiresAtMsOf(accessToken, expiresIn)
  })
}

/**
 * Removes the signed-in user's Defra ID tokens from the session and returns
 * what was there.
 * @param {import('@hapi/hapi').Request} request
 * @returns {object | undefined} the session that was removed
 */
export function clearDefraIdSession(request) {
  const session = request.yar.get(sessionKey)
  request.yar.clear(sessionKey)
  return session
}

async function refreshDefraIdSession(request, session) {
  const tokens = await refreshTokens(
    session.refreshToken,
    request.server.app.defraId
  )
  saveDefraIdSession(request, {
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token ?? session.refreshToken,
    idToken: tokens.id_token ?? session.idToken,
    expiresIn: tokens.expires_in,
    contactId: session.contactId
  })
  request.logger.info(
    { contactId: session.contactId },
    'Defra ID access token refreshed'
  )
  return request.yar.get(sessionKey)
}

/**
 * Returns the signed-in user's Defra ID session, refreshing the access token
 * first when it expires within the refresh window. Returns undefined when no
 * one is signed in, or when the token has expired and cannot be refreshed, in
 * which case the session is cleared.
 * @param {import('@hapi/hapi').Request} request
 * @returns {Promise<{ accessToken: string, refreshToken?: string, idToken: string, contactId: string|number, expiresAtMs: number } | undefined>} the session
 */
export async function getDefraIdSession(request) {
  const session = request.yar.get(sessionKey)
  if (!session) {
    return undefined
  }

  const refreshWindowMs =
    config.get('defraId.tokenRefreshWindowSeconds') * msPerSecond
  if (session.expiresAtMs - refreshWindowMs > Date.now()) {
    return session
  }

  if (!session.refreshToken) {
    request.logger.info(
      { contactId: session.contactId },
      'Defra ID access token expired with no refresh token, signing out'
    )
    request.yar.clear(sessionKey)
    return undefined
  }

  try {
    return await refreshDefraIdSession(request, session)
  } catch (err) {
    request.logger.warn(
      { err, contactId: session.contactId },
      'Defra ID token refresh failed, signing out'
    )
    request.yar.clear(sessionKey)
    return undefined
  }
}
