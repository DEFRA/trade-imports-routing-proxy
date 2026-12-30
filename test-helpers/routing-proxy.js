import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { afterAll, beforeAll, beforeEach } from 'vitest'

import { config } from '#/config/config.js'
import { createServer } from '#/server/server.js'
import { upstreamOverrideVariable } from '#/server/routes/forwarding/upstream-address.js'
import {
  startRecordingUpstream,
  unansweredAddress
} from './recording-upstream.js'

export const INS_FRONTEND = 'trade-imports-ins-frontend'

export const INS_ADMINISTRATION = 'trade-imports-ins-administration'

const createdConfigRoots = []

afterAll(async () => {
  for (const configRoot of createdConfigRoots.splice(0)) {
    await rm(configRoot, { recursive: true, force: true })
  }
})

/**
 * Writes files into a new temporary folder laid out as `cdp-nginx/`, removed
 * once the test file's tests have run.
 *
 * @param {Record<string, object | string>} files - each file's path under the
 *   folder, such as `local/trade-imports-ins-frontend.json`, and its content:
 *   an object written as JSON, or text written as it is
 * @returns {Promise<string>} the folder
 */
export const routingConfigFolder = async (files) => {
  const configRoot = await mkdtemp(path.join(tmpdir(), 'cdp-nginx-'))
  createdConfigRoots.push(configRoot)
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

const configRootFor = ({ nginx, files, environment = 'local' }) => {
  if (nginx) {
    return routingConfigFolder({
      [`${environment}/${INS_FRONTEND}.json`]: { nginx }
    })
  }
  return files ? routingConfigFolder(files) : undefined
}

const proxyRoutedBy = async ({ nginx, files, ...settings }) =>
  createProxyWith({
    ...settings,
    configRoot: await configRootFor({
      nginx,
      files,
      environment: settings.environment
    })
  })

/**
 * For the enclosing `describe`: starts a recording upstream for each service
 * in `upstreams`, gives each service in `unansweredUpstreams` an address
 * nothing answers on, and builds the proxy routed to them; clears what each
 * upstream received before every test, and stops them all afterwards.
 *
 * @param {object} routing
 * @param {object} [routing.nginx] - a tenant file's `"nginx"` object; by
 *   default the committed routing
 * @param {Record<string, object | string>} [routing.files] - a whole config
 *   folder, as `routingConfigFolder` takes it, in place of `nginx`; never
 *   with it
 * @param {string} [routing.environment] - defaults to `local`
 * @param {number} [routing.trustedHops] - defaults to the setting's default
 * @param {Record<string, Parameters<typeof startRecordingUpstream>[0]>} [routing.upstreams]
 *   - each service to record, with how its upstream answers
 * @param {string[]} [routing.unansweredUpstreams]
 * @returns {{
 *   proxy: import('@hapi/hapi').Server,
 *   upstreams: Record<string, Awaited<ReturnType<typeof startRecordingUpstream>>>
 * }} filled in before the first test
 * @throws {Error} when given both `nginx` and `files`
 */
export const useRoutedProxy = ({
  upstreams = {},
  unansweredUpstreams = [],
  ...routing
}) => {
  if (routing.nginx && routing.files) {
    throw new Error('useRoutedProxy takes nginx or files, not both')
  }
  const started = { proxy: undefined, upstreams: {} }

  beforeAll(async () => {
    for (const [service, options] of Object.entries(upstreams)) {
      started.upstreams[service] = await startRecordingUpstream(options)
    }
    const addresses = Object.fromEntries(
      Object.entries(started.upstreams).map(([service, { url }]) => [
        service,
        url
      ])
    )
    for (const service of unansweredUpstreams) {
      addresses[service] = await unansweredAddress()
    }
    started.proxy = await proxyRoutedBy({ ...routing, upstreams: addresses })
  })

  afterAll(async () => {
    await started.proxy?.stop({ timeout: 0 })
    for (const upstream of Object.values(started.upstreams)) {
      await upstream.stop()
    }
  })

  beforeEach(() => {
    for (const upstream of Object.values(started.upstreams)) {
      upstream.received.length = 0
    }
  })

  return started
}

/**
 * @param {string} payload - an HTML page
 * @returns {string | undefined} the text of the page's first `<h1>`
 */
export const headingOf = (payload) =>
  /<h1[^>]*>([^<]*)<\/h1>/.exec(payload)?.[1]
