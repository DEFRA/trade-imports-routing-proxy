import { config } from '#/config/config.js'
import { tenantFields } from '#/server/common/helpers/logging/log-fields.js'
import { inboundForwardedForCount, trustedClient } from './trusted-client.js'

const HEADERS_ONLY_THE_PROXY_SETS = [
  'x-forwarded-prefix',
  'x-forwarded-port',
  'connection',
  'proxy-connection',
  'keep-alive',
  'te',
  'upgrade',
  'expect'
]

/**
 * The headers the default backend gets: the browser's `Host` as
 * `X-Forwarded-Host`, and the trusted client's address and scheme.
 */
export const defaultBackendHeaders = [
  { name: 'x-forwarded-host', value: { variable: 'http_host' } },
  { name: 'x-forwarded-for', value: { variable: 'remote_addr' } },
  { name: 'x-forwarded-proto', value: { variable: 'scheme' } }
]

const tracingHeader = config.get('tracing.header')

const variableValues = (request, trustedHops) => {
  const { address, scheme } = trustedClient(request, trustedHops)
  return {
    remote_addr: address,
    scheme,
    http_host: request.headers.host ?? ''
  }
}

const headerValuesOf = (request, headers, trustedHops) => {
  const variables = variableValues(request, trustedHops)
  const traceId = request.headers[tracingHeader]
  return [
    ...headers.map(({ name, value }) => [
      name,
      'literal' in value ? value.literal : variables[value.variable]
    ]),
    ...(traceId ? [[tracingHeader, traceId]] : [])
  ]
}

const decideHeaders = (request, headers, trustedHops) => {
  const values = headerValuesOf(request, headers, trustedHops)
  const named = new Set(values.map(([name]) => name))
  return {
    sent: Object.fromEntries(values.filter(([, value]) => value !== '')),
    dropped: [
      ...values.filter(([, value]) => value === '').map(([name]) => name),
      ...HEADERS_ONLY_THE_PROXY_SETS.filter((name) => !named.has(name))
    ]
  }
}

const logForwarded = (request, service, sent) => {
  request.logger.debug(
    tenantFields({
      upstream: service,
      forwardedProto: sent['x-forwarded-proto'],
      forwardedForSet: 'x-forwarded-for' in sent,
      inboundForwardedForCount: inboundForwardedForCount(request)
    }),
    'Forwarding request'
  )
}

/**
 * A route pre-handler that works out the headers an upstream gets, removes
 * from the request those it must not get, and returns those to set over the
 * browser's: each header in `headers` with its value, the trace header, and
 * none whose value is empty. `X-Forwarded-Prefix`, `X-Forwarded-Port`,
 * `Connection`, `Proxy-Connection`, `Keep-Alive`, `TE`, `Upgrade` and `Expect`
 * are removed unless `headers` sets them. Writes one debug line saying what is
 * about to be forwarded.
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
    const { sent, dropped } = decideHeaders(request, headers, trustedHops)
    for (const name of dropped) {
      delete request.headers[name]
    }
    logForwarded(request, service, sent)
    return sent
  }
