import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { config } from '#/config/config.js'
import { createServer } from '#/server/server.js'
import { upstreamOverrideVariable } from '#/server/routes/forwarding/upstream-address.js'

const DEFAULT_BACKEND = 'trade-imports-ins-frontend'

/**
 * Writes files into a new temporary folder laid out as `cdp-nginx/`.
 *
 * @param {Record<string, object | string>} files - each file's path under the
 *   folder, such as `local/trade-imports-ins-frontend.json`, and its content:
 *   an object written as JSON, or text written as it is
 * @returns {Promise<string>} the folder
 */
export const routingConfigFolder = async (files) => {
  const configRoot = await mkdtemp(path.join(tmpdir(), 'cdp-nginx-'))
  for (const [filePath, content] of Object.entries(files)) {
    const fullPath = path.join(configRoot, filePath)
    await mkdir(path.dirname(fullPath), { recursive: true })
    await writeFile(
      fullPath,
      typeof content === 'string' ? content : JSON.stringify(content)
    )
  }
  return configRoot
}

const replaceVariables = (replacements) => {
  const previous = Object.fromEntries(
    Object.keys(replacements).map((name) => [name, process.env[name]])
  )
  const assign = (values) => {
    for (const [name, value] of Object.entries(values)) {
      if (value === undefined) {
        delete process.env[name]
      } else {
        process.env[name] = value
      }
    }
  }
  assign(replacements)
  return () => assign(previous)
}

/**
 * Points the proxy's routing settings at a config folder and environment, and
 * sets or unsets each upstream's address override, until the returned
 * function puts every one back.
 *
 * @param {object} settings
 * @param {string} [settings.configRoot] - defaults to the committed `cdp-nginx/`
 * @param {string} [settings.environment] - defaults to `local`
 * @param {Record<string, string | undefined>} [settings.upstreams] - each
 *   service's override address; `undefined` unsets it
 * @param {number} [settings.trustedHops] - defaults to the setting's default
 * @returns {() => void} puts the settings and variables back
 */
export const useRoutingSettings = ({
  configRoot = config.get('routing.configRoot'),
  environment = 'local',
  upstreams = {},
  trustedHops = config.get('routing.trustedHops')
}) => {
  const previous = {
    'routing.configRoot': config.get('routing.configRoot'),
    cdpEnvironment: config.get('cdpEnvironment'),
    'routing.trustedHops': config.get('routing.trustedHops')
  }
  config.set('routing.configRoot', configRoot)
  config.set('cdpEnvironment', environment)
  config.set('routing.trustedHops', trustedHops)
  const restoreVariables = replaceVariables(
    Object.fromEntries(
      Object.entries(upstreams).map(([service, url]) => [
        upstreamOverrideVariable(service),
        url
      ])
    )
  )
  return () => {
    restoreVariables()
    for (const [key, value] of Object.entries(previous)) {
      config.set(key, value)
    }
  }
}

/**
 * Builds and initialises the proxy with the given routing settings, then puts
 * the settings back, whether or not it built.
 *
 * @param {Parameters<typeof useRoutingSettings>[0]} settings
 * @returns {Promise<import('@hapi/hapi').Server>} the initialised server
 */
export const createProxyWith = async (settings) => {
  const restore = useRoutingSettings(settings)
  try {
    const server = await createServer()
    await server.initialize()
    return server
  } finally {
    restore()
  }
}

/**
 * Builds and initialises the proxy from one `"nginx"` object, written to a
 * temporary `<environment>/trade-imports-ins-frontend.json`.
 *
 * @param {object} nginx - the tenant file's `"nginx"` object
 * @param {Omit<Parameters<typeof useRoutingSettings>[0], 'configRoot'>} [settings]
 * @returns {Promise<import('@hapi/hapi').Server>} the initialised server
 */
export const createProxyRoutedBy = async (nginx, settings = {}) => {
  const environment = settings.environment ?? 'local'
  const configRoot = await routingConfigFolder({
    [`${environment}/${DEFAULT_BACKEND}.json`]: { nginx }
  })
  return createProxyWith({ ...settings, environment, configRoot })
}
