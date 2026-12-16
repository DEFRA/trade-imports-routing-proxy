import { createPipeline } from '@defra/cdp-log-pipeline'
import { pino } from 'pino'
import { afterEach, beforeAll, beforeEach, expect, vi } from 'vitest'

import { config } from '#/config/config.js'
import { createLogger } from '#/server/common/helpers/logging/logger.js'
import {
  logDestination,
  loggerOptions
} from '#/server/plugins/logger-options.js'

/**
 * Matches the fields the ECS format writes on every line, whatever the code
 * logs: spread it into an expected line to compare the rest exactly.
 */
export const ECS_PLATFORM_FIELDS = {
  '@timestamp': expect.any(String),
  'ecs.version': expect.any(String),
  'event.dataset': expect.any(String),
  'host.hostname': expect.any(String),
  'process.pid': expect.any(Number),
  'service.name': expect.any(String)
}

/**
 * The `http.request` that every line written through `request.logger` carries
 * beside `url.path`.
 *
 * @param {string} [method] - the request's method, in capitals
 */
export const ecsHttpRequest = (method = 'GET') => ({
  method,
  id: expect.stringMatching(/^\d+:/)
})

/**
 * The `http` object of a line written through `request.logger` that carries no
 * response. Spread it into an expected line.
 *
 * @param {string} [method] - the request's method, in capitals
 */
export const ecsRequestFields = (method = 'GET') => ({
  http: { request: ecsHttpRequest(method) }
})

/** The ECS `error` that `err` is written as. */
export const ecsError = (err) => ({
  type: err.name,
  message: err.message,
  ...(err.code === undefined ? {} : { code: err.code }),
  stack_trace: expect.stringMatching(new RegExp(`^${err.name}: `))
})

const cdpLogPipeline = createPipeline({
  serviceName: config.get('serviceName'),
  serviceVersion: config.get('serviceVersion')
})

const topLevelKeysOf = (text) => {
  const jsonTokens = /"(?:[^"\\]|\\["\\/bfnrt]|\\u[0-9a-fA-F]{4})*"|[{}[\]:]/g
  const openers = new Set(['{', '['])
  const closers = new Set(['}', ']'])
  const tokens = text.match(jsonTokens) ?? []
  let depth = 0
  const keys = []
  tokens.forEach((token, index) => {
    depth += Number(openers.has(token)) - Number(closers.has(token))
    const isKeyOfTopLevelObject =
      depth === 1 && !openers.has(token) && tokens[index + 1] === ':'
    if (isKeyOfTopLevelObject) {
      keys.push(JSON.parse(token))
    }
  })
  return keys
}

const repeatedTopLevelKeysOf = (text) => {
  const keys = topLevelKeysOf(text)
  return keys.filter((key, index) => keys.indexOf(key) !== index)
}

/**
 * Runs one line, as written, through CDP's log pipeline.
 *
 * @param {string} text - the line
 * @returns {string[]} why CDP would not keep the line whole: it is not
 *   indexed, it is rejected, a field is dropped other than one the formatter
 *   writes and the service cannot stop, or a top-level key is repeated. Empty
 *   when CDP keeps the line whole.
 */
export const reasonsCdpWouldNotKeepTheLine = (text) => {
  const fieldsTheFormatterWritesAndTheServiceCannotStop = new Set([
    'event.dataset'
  ])
  const { outcome, errors = [], report } = cdpLogPipeline(text)
  return [
    ...(outcome === 'indexed' ? [] : [`not indexed, ${outcome}`]),
    ...errors.map((error) => `rejected, ${error}`),
    ...(report?.dropped ?? [])
      .filter(
        (path) => !fieldsTheFormatterWritesAndTheServiceCannotStop.has(path)
      )
      .map((path) => `dropped ${path}`),
    ...repeatedTopLevelKeysOf(text).map((key) => `repeated key ${key}`)
  ]
}

const expectCdpKeepsLine = (text) => {
  expect
    .soft(
      reasonsCdpWouldNotKeepTheLine(text),
      `what CDP would not keep of "${JSON.parse(text).message}"`
    )
    .toEqual([])
}

/**
 * A stream that keeps each line written to it, parsed, in `lines`, and fails
 * the running test for a line CDP's log pipeline would not keep whole.
 *
 * @param {object[]} lines - receives each parsed line, in the order written
 * @returns {{ write: (text: string) => void }} the stream
 */
export const recordingStream = (lines) => ({
  write: (text) => {
    expectCdpKeepsLine(text)
    lines.push(JSON.parse(text))
  }
})

/**
 * Keeps, parsed in `lines`, every line written to `destination` in place of
 * writing it, until the returned spy is restored. Each line is checked as
 * `recordingStream` checks it.
 *
 * @param {{ write: (text: string) => void }} destination - the output of a
 *   logger module, such as a `logDestination` a test imported itself after
 *   `vi.resetModules()`
 * @param {object[]} lines - receives each parsed line, in the order written
 * @returns {import('vitest').MockInstance} the spy; `mockRestore()` puts the
 *   destination back
 */
export const recordLogsWrittenTo = (destination, lines) =>
  vi
    .spyOn(destination, 'write')
    .mockImplementation(recordingStream(lines).write)

/**
 * A logger with the service's own ECS options that keeps each line it writes,
 * at debug and above, parsed in `entries`, in the order written. A line CDP's
 * log pipeline does not index, one that loses a field in it other than
 * `event.dataset`, or one that repeats a top-level key, fails the running
 * test.
 *
 * @param {object} [options]
 * @param {(line: object) => void} [options.onLine] - called with each parsed
 *   line as it is written
 * @returns {import('pino').Logger & { entries: object[] }} the logger
 */
export const recordingLogger = ({ onLine = () => {} } = {}) => {
  const entries = []
  const stream = recordingStream(entries)
  const logger = pino(
    { ...loggerOptions, enabled: true, level: 'debug' },
    {
      write: (text) => {
        stream.write(text)
        onLine(entries.at(-1))
      }
    }
  )
  return Object.assign(logger, { entries })
}

/** The whole ECS line for `message` at `level`, with `fields` as written. */
export const ecsLine = ({ level, message, fields = {} }) => ({
  ...ECS_PLATFORM_FIELDS,
  'log.level': level,
  message,
  ...fields
})

/**
 * Keeps, parsed, every line the module logger and its child loggers write at
 * the configured log level during each test of the enclosing `describe`, in
 * place of the logger's output. Needs `LOG_FORMAT` `ecs`. Puts back the logger's
 * level and output afterwards. A line CDP's log pipeline does not index, one
 * that loses a field in it other than `event.dataset`, or one that repeats a
 * top-level key, fails the running test.
 *
 * @param {object} [options]
 * @param {boolean} [options.resetModules] - reset the module registry before
 *   the first test and record the logger modules imported after it
 * @returns {{
 *   lines: () => object[],
 *   linesWithMessage: (message: string) => object[],
 *   levelledMessages: () => Array<{ level: string, message: string }>
 * }} readers of the parsed lines, each in the order written: every line; those
 *   with the given message; and every line as its `{ level, message }`
 */
export const recordEcsLogLines = ({ resetModules = false } = {}) => {
  let logger = createLogger()
  let destination = logDestination
  const lines = []
  let levelBefore
  let recording

  if (resetModules) {
    beforeAll(async () => {
      vi.resetModules()
      logger = (
        await import('#/server/common/helpers/logging/logger.js')
      ).createLogger()
      destination = (await import('#/server/plugins/logger-options.js'))
        .logDestination
    })
  }

  beforeEach(() => {
    lines.length = 0
    levelBefore = logger.level
    logger.level = config.get('log.level')
    recording = recordLogsWrittenTo(destination, lines)
  })

  afterEach(() => {
    recording.mockRestore()
    logger.level = levelBefore
  })

  return {
    lines: () => [...lines],
    linesWithMessage: (message) =>
      lines.filter((line) => line.message === message),
    levelledMessages: () =>
      lines.map((line) => ({ level: line['log.level'], message: line.message }))
  }
}
