import Boom from '@hapi/boom'
import Jwt from '@hapi/jwt'

import { config } from '#/config/config.js'
import { readVerifiedClaims } from '#/server/common/helpers/oidc-provider.js'
import { isSafeRedirect } from '#/server/common/helpers/is-safe-redirect.js'
import {
  clearDefraIdSession,
  saveDefraIdSession
} from '#/server/common/helpers/defra-id-session.js'
import { signedInPath, signInPath } from './paths.js'

const signInSessionKey = 'signIn'
const returnPathSessionKey = 'signInReturnPath'

function claimRows(claims) {
  return Object.entries(claims).map(([name, value]) => ({
    key: { text: name },
    value: { text: typeof value === 'string' ? value : JSON.stringify(value) }
  }))
}

/**
 * Returns the ID token claims, the access token claims when given, and the
 * token response metadata, as summary-list rows. Never includes a token.
 * @param {object} signIn
 * @param {Record<string, any>} signIn.idTokenClaims
 * @param {Record<string, any>} [signIn.accessTokenClaims]
 * @param {number} signIn.expiresIn
 * @param {string} signIn.scope
 * @param {boolean} signIn.refreshTokenReturned
 * @returns {{
 *   idTokenClaims: object[],
 *   accessTokenClaims: object[] | undefined,
 *   tokenResponse: object[]
 * }} summary-list rows in three groups; accessTokenClaims is undefined when no access token claims are given
 */
export function describeSignIn({
  idTokenClaims,
  accessTokenClaims,
  expiresIn,
  scope,
  refreshTokenReturned
}) {
  return {
    idTokenClaims: claimRows(idTokenClaims),
    accessTokenClaims: accessTokenClaims && claimRows(accessTokenClaims),
    tokenResponse: [
      { key: { text: 'expires_in' }, value: { text: String(expiresIn) } },
      { key: { text: 'scope' }, value: { text: scope } },
      {
        key: { text: 'refresh token returned' },
        value: { text: refreshTokenReturned ? 'Yes' : 'No' }
      }
    ]
  }
}

function decodedAccessTokenClaims(accessToken, idToken) {
  return accessToken === idToken
    ? undefined
    : Jwt.token.decode(accessToken).decoded.payload
}

/**
 * Keeps the path to return to after sign-in, when the sign-in request names a
 * safe one in its redirect query parameter.
 * @param {import('@hapi/hapi').Request} request
 * @param {import('@hapi/hapi').ResponseToolkit} h
 */
export function rememberReturnPath(request, h) {
  const { redirect } = request.query
  if (isSafeRedirect(redirect)) {
    request.yar.set(returnPathSessionKey, redirect)
  }
  return h.continue
}

function takeReturnPath(request) {
  const returnPath = request.yar.get(returnPathSessionKey)
  request.yar.clear(returnPathSessionKey)
  return isSafeRedirect(returnPath) ? returnPath : '/'
}

/**
 * The Defra ID sign-out page, which returns the user to the configured
 * sign-out redirect URL.
 * @param {string} [endSessionEndpoint] the identity provider's end_session_endpoint
 * @returns {string} the sign-out URL
 */
export function defraIdSignOutUrl(endSessionEndpoint) {
  const discoveryUrl = new URL(config.get('defraId.oidcDiscoveryUrl'))
  const signOutUrl = new URL(
    endSessionEndpoint ??
      `${discoveryUrl.origin}${discoveryUrl.pathname.replace('/.well-known/openid-configuration', '')}/signout`
  )
  signOutUrl.searchParams.set(
    'post_logout_redirect_uri',
    config.get('defraId.signOutRedirectUrl')
  )
  return signOutUrl.toString()
}

export const signInController = {
  handler(_request, h) {
    return h.redirect(signedInPath)
  }
}

export const signOutController = {
  handler(request, h) {
    const session = clearDefraIdSession(request)
    request.yar.clear(signInSessionKey)
    request.logger.info({ contactId: session?.contactId }, 'Signed out')
    return h.redirect(
      defraIdSignOutUrl(request.server.app.defraId.endSessionEndpoint)
    )
  }
}

export const signInCallbackController = {
  async handler(request, h) {
    if (!request.auth.isAuthenticated) {
      request.logger.warn(
        { err: request.auth.error },
        'Defra ID sign-in failed'
      )
      throw Boom.unauthorized()
    }

    const {
      token: accessToken,
      refreshToken,
      profile
    } = request.auth.credentials
    let idTokenClaims

    try {
      idTokenClaims = await readVerifiedClaims(
        profile.idToken,
        request.server.app.defraId
      )
    } catch (err) {
      request.logger.warn({ err }, 'Defra ID token refused')
      throw Boom.unauthorized()
    }

    saveDefraIdSession(request, {
      accessToken,
      refreshToken,
      idToken: profile.idToken,
      expiresIn: profile.expiresIn,
      contactId: idTokenClaims.contactId
    })
    request.yar.set(signInSessionKey, {
      idTokenClaims,
      accessTokenClaims: decodedAccessTokenClaims(accessToken, profile.idToken),
      expiresIn: profile.expiresIn,
      scope: profile.scope,
      refreshTokenReturned: profile.refreshTokenReturned
    })
    request.logger.info(
      {
        contactId: idTokenClaims.contactId,
        sessionId: idTokenClaims.sessionId,
        correlationId: idTokenClaims.correlationId
      },
      'Defra ID sign-in completed'
    )

    return h.redirect(takeReturnPath(request))
  }
}

export const signedInController = {
  handler(request, h) {
    const signIn = request.yar.get(signInSessionKey)

    if (!signIn) {
      request.logger.info('No sign-in in the session, starting one')
      return h.redirect(signInPath)
    }

    return h.view('sign-in/signed-in', {
      pageTitle: 'Signed in',
      heading: 'Signed in',
      signIn: describeSignIn(signIn)
    })
  }
}
