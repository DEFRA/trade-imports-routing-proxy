import path from 'node:path'
import { readdirSync, readFileSync } from 'node:fs'
import Joi from 'joi'

import { healthPath, keptPathPrefixes } from './kept-paths.js'
import { readLocationOptions } from './location-options.js'
import { RoutingConfigError } from './routing-config-error.js'
import { upstreamAddress } from './upstream-address.js'

const SERVICE_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const PATH_SEGMENT = /^[A-Za-z0-9_-]+$/

const nullableListOf = (item) => Joi.array().items(item).allow(null)

const additionalLocationSchema = Joi.object({
  location_path: Joi.string().required(),
  location_upstream: Joi.string().required(),
  nginx_location_options: nullableListOf(Joi.string())
})

const nginxConfigSchema = Joi.object({
  additional_paths: nullableListOf(Joi.string()),
  additional_locations: nullableListOf(additionalLocationSchema),
  server_options: nullableListOf(Joi.string()),
  vanity_urls: nullableListOf(Joi.object().unknown()),
  block_direct_vpn_access: Joi.boolean(),
  json_errors: Joi.boolean(),
  no_default_backend: Joi.boolean().allow(null),
  rate_limit_zone: Joi.string().valid('high', 'medium', 'low').allow(null),
  rate_limit_burst: Joi.number().integer().allow(null)
})

const tenantFileSchema = Joi.object({ nginx: nginxConfigSchema.required() })

const isSet = {
  list: (value) => Array.isArray(value) && value.length > 0,
  flag: (value) => value === true,
  value: (value) => value != null
}

const unsupportedKeys = {
  additional_paths: isSet.list,
  server_options: isSet.list,
  vanity_urls: isSet.list,
  block_direct_vpn_access: isSet.flag,
  json_errors: isSet.flag,
  rate_limit_zone: isSet.value,
  rate_limit_burst: isSet.value
}

const tenantFileIn = (folder) => {
  const files = readdirSync(folder).filter((name) => name.endsWith('.json'))
  if (files.length !== 1) {
    throw new RoutingConfigError(
      files.length === 0 ? 'missing file' : 'more than one file'
    )
  }
  return files[0]
}

const tenantFileContent = (filePath) => {
  try {
    return JSON.parse(readFileSync(filePath, 'utf8'))
  } catch (error) {
    throw new RoutingConfigError('unreadable file', {}, { cause: error })
  }
}

const schemaRefusal = (error) => {
  const [{ type, path: keyPath }] = error.details
  const reason = type === 'object.unknown' ? 'unknown key' : 'invalid value'
  return new RoutingConfigError(reason, { key: keyPath.join('.') })
}

const validatedNginxConfig = (content) => {
  const { error, value } = tenantFileSchema.validate(content, {
    convert: false
  })
  if (error) {
    throw schemaRefusal(error)
  }
  return value.nginx
}

const refuseUnsupportedKeys = (nginxConfig) => {
  for (const [key, isKeySet] of Object.entries(unsupportedKeys)) {
    if (isKeySet(nginxConfig[key])) {
      throw new RoutingConfigError('unsupported key', { key })
    }
  }
}

const isUnderKeptPath = (locationPath) =>
  keptPathPrefixes.some((prefix) => `${locationPath}/`.startsWith(prefix))

const isLocationPathAllowed = (locationPath) => {
  const [leading, ...segments] = locationPath.split('/')
  return (
    leading === '' &&
    segments.length > 0 &&
    segments.every((segment) => PATH_SEGMENT.test(segment)) &&
    locationPath !== healthPath &&
    !isUnderKeptPath(locationPath)
  )
}

const refuseDuplicatePaths = (locations) => {
  const seen = new Set()
  for (const { path: locationPath } of locations) {
    const caseless = locationPath.toLowerCase()
    if (seen.has(caseless)) {
      throw new RoutingConfigError('duplicate path', { locationPath })
    }
    seen.add(caseless)
  }
}

const refuseBadServiceName = (service) => {
  if (!SERVICE_NAME.test(service)) {
    throw new RoutingConfigError('bad upstream', { service })
  }
}

const locationOf = (additionalLocation, environment, variables) => {
  const {
    location_path: locationPath,
    location_upstream: service,
    nginx_location_options: optionLines
  } = additionalLocation
  try {
    if (!isLocationPathAllowed(locationPath)) {
      throw new RoutingConfigError('bad location path')
    }
    refuseBadServiceName(service)
    const { headers, readTimeoutMs } = readLocationOptions(optionLines ?? [])
    return {
      path: locationPath,
      service,
      address: upstreamAddress(service, environment, variables),
      headers,
      readTimeoutMs
    }
  } catch (error) {
    throw error instanceof RoutingConfigError
      ? error.within({ locationPath })
      : error
  }
}

const defaultBackendOf = (nginxConfig, service, environment, variables) => {
  if (nginxConfig.no_default_backend) {
    return null
  }
  return { service, address: upstreamAddress(service, environment, variables) }
}

const routingIn = (folder, environment, variables) => {
  const file = tenantFileIn(folder)
  try {
    const nginxConfig = validatedNginxConfig(
      tenantFileContent(path.join(folder, file))
    )
    refuseUnsupportedKeys(nginxConfig)
    const service = path.basename(file, '.json')
    refuseBadServiceName(service)
    const locations = (nginxConfig.additional_locations ?? []).map(
      (additionalLocation) =>
        locationOf(additionalLocation, environment, variables)
    )
    refuseDuplicatePaths(locations)
    return {
      defaultBackend: defaultBackendOf(
        nginxConfig,
        service,
        environment,
        variables
      ),
      locations
    }
  } catch (error) {
    throw error instanceof RoutingConfigError ? error.within({ file }) : error
  }
}

/**
 * Reads and checks the routing for one environment from
 * `<configRoot>/<environment>/<service>.json`, whose `"nginx"` object is a CDP
 * tenant file's. The file's name is the default backend's service.
 *
 * @param {object} settings
 * @param {string} settings.configRoot - the folder holding one folder per environment
 * @param {string} settings.environment - the CDP environment
 * @param {Record<string, string | undefined>} settings.variables - the
 *   process environment, for each upstream's address override
 * @returns {{
 *   defaultBackend: { service: string, address: string } | null,
 *   locations: Array<{
 *     path: string,
 *     service: string,
 *     address: string,
 *     headers: Array<{ name: string, value: { literal: string } | { variable: string } }>,
 *     readTimeoutMs: number | undefined
 *   }>
 * }} the service unmatched paths go to, unless `no_default_backend` is set,
 *   and each additional location in the file's order
 * @throws {RoutingConfigError} naming the check that failed and where
 */
export const readRouting = ({ configRoot, environment, variables }) => {
  const folder = path.join(configRoot, environment)
  try {
    return routingIn(folder, environment, variables)
  } catch (error) {
    if (error.code === 'ENOENT') {
      throw new RoutingConfigError(
        'missing file',
        { environment },
        { cause: error }
      )
    }
    throw error instanceof RoutingConfigError
      ? error.within({ environment })
      : error
  }
}
