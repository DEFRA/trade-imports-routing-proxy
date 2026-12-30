import proxyAddr from 'proxy-addr'

const listEntries = (header) =>
  (header ?? '')
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry !== '')

/**
 * The number of entries in a request's inbound `X-Forwarded-For`.
 *
 * @param {import('@hapi/hapi').Request} request
 * @returns {number}
 */
export const inboundForwardedForCount = (request) =>
  listEntries(request.headers['x-forwarded-for']).length

/**
 * The client's address and scheme as the furthest trusted hop saw them: the
 * connection itself, then each `X-Forwarded-For` entry from the end, up to
 * `trustedHops` hops. The scheme is the `X-Forwarded-Proto` entry for that
 * hop, or the connection's own when no hop's entry is there.
 *
 * @param {import('@hapi/hapi').Request} request
 * @param {number} trustedHops - how many hops to trust, the connection included
 * @returns {{ address: string, scheme: string }}
 */
export const trustedClient = (request, trustedHops) => {
  const addresses = proxyAddr.all(
    request.raw.req,
    (_address, hop) => hop < trustedHops
  )
  const forwardedHopsUsed = addresses.length - 1
  const forwardedSchemes = listEntries(request.headers['x-forwarded-proto'])
  const forwardedScheme =
    forwardedHopsUsed > 0
      ? forwardedSchemes[forwardedSchemes.length - forwardedHopsUsed]
      : undefined
  return {
    address: addresses.at(-1),
    scheme: forwardedScheme ?? request.server.info.protocol
  }
}
