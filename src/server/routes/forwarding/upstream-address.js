import { RoutingConfigError } from './routing-config-error.js'

const LOCAL_ENVIRONMENT = 'local'

/**
 * The name of the environment variable that overrides a service's address.
 *
 * @param {string} service - a CDP service name, such as `trade-imports-ins-frontend`
 * @returns {string} such as `UPSTREAM_TRADE_IMPORTS_INS_FRONTEND_URL`
 */
export const upstreamOverrideVariable = (service) =>
  `UPSTREAM_${service.toUpperCase().replaceAll('-', '_')}_URL`

const overrideAddress = (service, variable, value) => {
  const url = URL.canParse(value) ? new URL(value) : null
  if (!url || !['http:', 'https:'].includes(url.protocol)) {
    throw new RoutingConfigError('bad override', { service, variable })
  }
  let end = value.length
  while (value[end - 1] === '/') {
    end -= 1
  }
  return value.slice(0, end)
}

/**
 * The address a service is forwarded to: its `UPSTREAM_<SERVICE>_URL`
 * override when set, otherwise `https://<service>.<environment>.cdp-int.defra.cloud`.
 *
 * @param {string} service - a CDP service name
 * @param {string} environment - the CDP environment
 * @param {Record<string, string | undefined>} variables - the process environment
 * @returns {string} the address, with no trailing `/`
 * @throws {RoutingConfigError} when the override is not an absolute http(s)
 *   URL, or is missing in `local`, which has no cdp-int host
 */
export const upstreamAddress = (service, environment, variables) => {
  const variable = upstreamOverrideVariable(service)
  const override = variables[variable]
  if (override) {
    return overrideAddress(service, variable, override)
  }
  if (environment === LOCAL_ENVIRONMENT) {
    throw new RoutingConfigError('missing override', { service, variable })
  }
  return `https://${service}.${environment}.cdp-int.defra.cloud`
}
