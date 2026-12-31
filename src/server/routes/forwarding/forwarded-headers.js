import { tenantFields } from '#/server/common/helpers/logging/log-fields.js'
import { inboundForwardedForCount, trustedClient } from './trusted-client.js'

const variableValueOf = {
  remote_addr: ({ client }) => client().address,
  scheme: ({ client }) => client().scheme,
  http_host: ({ request }) => request.headers.host ?? ''
}

/** The nginx variables a header value may name, each without its `$`. */
export const supportedVariables = Object.keys(variableValueOf)

/**
 * The headers the default backend gets: the browser's `Host` as
 * `X-Forwarded-Host`, and the trusted client's address and scheme.
 */
export const defaultBackendHeaders = [
  { name: 'x-forwarded-host', value: { variable: 'http_host' } },
  { name: 'x-forwarded-for', value: { variable: 'remote_addr' } },
  { name: 'x-forwarded-proto', value: { variable: 'scheme' } }
]

const headerValuesOf = (request, headers, trustedHops) => {
  let trusted
  const client = () => (trusted ??= trustedClient(request, trustedHops))
  return headers.map(({ name, value }) => [
    name,
    'literal' in value
      ? value.literal
      : variableValueOf[value.variable]({ request, client })
  ])
}

const headersToSetAndRemove = (request, headers, trustedHops) => {
  const browserHeadersRemovedUnlessSet = [
    'x-forwarded-prefix',
    'x-forwarded-port',
    'connection',
    'proxy-connection',
    'keep-alive',
    'te',
    'upgrade',
    'expect'
  ]
  const values = headerValuesOf(request, headers, trustedHops)
  const named = new Set(values.map(([name]) => name))
  return {
    toSet: Object.fromEntries(values.filter(([, value]) => value !== '')),
    toRemove: [
      ...values.filter(([, value]) => value === '').map(([name]) => name),
      ...browserHeadersRemovedUnlessSet.filter((name) => !named.has(name))
    ]
  }
}

const logForwarded = (request, service, toSet) => {
  request.logger.debug(
    tenantFields({
      upstream: service,
      forwardedProto: toSet['x-forwarded-proto'],
      forwardedForSet: 'x-forwarded-for' in toSet,
      inboundForwardedForCount: inboundForwardedForCount(request)
    }),
    'Forwarding request'
  )
}

/**
 * A route pre-handler that works out the headers an upstream gets, removes
 * from the request those it must not get, and returns those to set over the
 * browser's: each header in `headers` with its value, and none whose value is
 * empty. `X-Forwarded-Prefix`, `X-Forwarded-Port`, `Connection`,
 * `Proxy-Connection`, `Keep-Alive`, `TE`, `Upgrade` and `Expect` are removed
 * unless `headers` sets them. Writes one debug line saying what is about to be
 * forwarded.
 *
 * @param {object} upstream
 * @param {string} upstream.service - the upstream's CDP service name, for the log
 * @param {Array<{ name: string, value: { literal: string } | { variable: string } }>} upstream.headers
 * @param {number} trustedHops - how many hops to trust for the client's
 *   address and scheme, the connection included
 * @returns {import('@hapi/hapi').Lifecycle.Method}
 */
export const stripChooseAndLogForwardedHeaders =
  ({ service, headers }, trustedHops) =>
  (request) => {
    const { toSet, toRemove } = headersToSetAndRemove(
      request,
      headers,
      trustedHops
    )
    for (const name of toRemove) {
      delete request.headers[name]
    }
    logForwarded(request, service, toSet)
    return toSet
  }
