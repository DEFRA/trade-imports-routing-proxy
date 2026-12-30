import hapi from '@hapi/hapi'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'

import { requestLogger } from './request-logger.js'
import {
  ecsError,
  ecsHttpRequest,
  ecsLine,
  ecsRequestFields,
  recordCdpCheckedLines
} from '#/test-helpers/ecs-log-lines.js'
import { config } from '#/config/config.js'

const isLeftOutOfTheRequestLog = (method, path) =>
  requestLogger.options.ignoreFunc(undefined, { method, path })

describe('#requestLogger', () => {
  test('Should leave GET /health out of the request log', () => {
    expect(isLeftOutOfTheRequestLog('get', '/health')).toBe(true)
  })

  test.each([
    ['post', '/health'],
    ['get', '/'],
    ['get', '/auth/sign-in'],
    ['get', '/healthcheck'],
    ['get', '/public/stylesheets/application.css'],
    ['get', '/favicon.ico'],
    ['get', '/nginx-error-assets/stylesheets/application.css']
  ])('Should log %s %s', (method, path) => {
    expect(isLeftOutOfTheRequestLog(method, path)).toBe(false)
  })
})

const PAGE_PATH = '/notifications/NOT-26-1'
const PAGE_SHOWN = 'Page shown'
const PAGE_FAILED = 'Page failed'
const REQUEST_COMPLETED = 'Request completed'

const pageShownHandler = (request) => {
  request.logger.info(PAGE_SHOWN)
  return 'ok'
}

describe('#requestLogger lines', () => {
  const ecsLog = recordCdpCheckedLines()
  let server

  beforeAll(async () => {
    server = hapi.server()
    await server.register(requestLogger)
    server.route([
      {
        method: 'GET',
        path: '/notifications/{reference}',
        handler: pageShownHandler
      },
      {
        method: 'POST',
        path: '/notifications/{reference}',
        handler: pageShownHandler
      },
      {
        method: 'GET',
        path: '/health',
        handler: pageShownHandler
      },
      {
        method: 'GET',
        path: '/public/app.css',
        handler: pageShownHandler
      },
      {
        method: 'GET',
        path: '/broken',
        handler: () => {
          throw new Error(PAGE_FAILED)
        }
      }
    ])
  })

  afterAll(() => server.stop({ timeout: 0 }))

  test('Should write a page line with only the request path, method and id from the request', async () => {
    await server.inject(PAGE_PATH)

    expect(ecsLog.linesWithMessage(PAGE_SHOWN)).toEqual([
      ecsLine({
        level: 'info',
        message: PAGE_SHOWN,
        fields: { url: { path: PAGE_PATH }, ...ecsRequestFields() }
      })
    ])
  })

  test('Should write the request method in capitals, so a POST is told from a GET to the same page', async () => {
    await server.inject({ method: 'POST', url: PAGE_PATH })

    expect(ecsLog.linesWithMessage(PAGE_SHOWN)).toEqual([
      ecsLine({
        level: 'info',
        message: PAGE_SHOWN,
        fields: { url: { path: PAGE_PATH }, ...ecsRequestFields('POST') }
      })
    ])
  })

  test('Should write the completed request under a fixed message, with its path, method, id, status and response time', async () => {
    await server.inject(PAGE_PATH)

    expect(ecsLog.lines().at(-1)).toEqual(
      ecsLine({
        level: 'info',
        message: REQUEST_COMPLETED,
        fields: {
          url: { path: PAGE_PATH },
          http: {
            request: ecsHttpRequest(),
            response: { status_code: 200 }
          },
          responseTime: expect.any(Number)
        }
      })
    )
  })

  test('Should write the trace id from the tracing header on the completed request, which is logged after the request has ended', async () => {
    const traceId = 'a1b2c3d4e5f60718293a4b5c6d7e8f90'

    await server.inject({
      url: PAGE_PATH,
      headers: { [config.get('tracing.header')]: traceId }
    })

    expect(ecsLog.lines().at(-1)).toEqual(
      expect.objectContaining({
        message: REQUEST_COMPLETED,
        trace: { id: traceId }
      })
    )
  })

  test('Should write a failed request as an error line under a fixed message with the error, and the completed request with status 500', async () => {
    const requestFailed = 'Request failed'

    await server.inject('/broken')

    expect(ecsLog.levelledMessages()).toEqual([
      { level: 'error', message: requestFailed },
      { level: 'info', message: REQUEST_COMPLETED }
    ])
    expect(ecsLog.linesWithMessage(requestFailed)).toEqual([
      ecsLine({
        level: 'error',
        message: requestFailed,
        fields: {
          url: { path: '/broken' },
          ...ecsRequestFields(),
          error: ecsError(new Error(PAGE_FAILED))
        }
      })
    ])
    expect(ecsLog.lines().at(-1).http.response).toEqual({ status_code: 500 })
  })

  test('Should write no line for GET /health', async () => {
    await server.inject('/health')

    expect(ecsLog.lines()).toEqual([])
  })

  test.each([
    ['/public/app.css', 200],
    ['/nginx-error-assets/missing.css', 404]
  ])(
    'Should write the completed request for %s with its path and status %i',
    async (path, statusCode) => {
      await server.inject(path)

      expect(ecsLog.linesWithMessage(REQUEST_COMPLETED)).toEqual([
        ecsLine({
          level: 'info',
          message: REQUEST_COMPLETED,
          fields: {
            url: { path },
            http: {
              request: ecsHttpRequest(),
              response: { status_code: statusCode }
            },
            responseTime: expect.any(Number)
          }
        })
      ])
    }
  )

  test('Should write a line on the server logger with no request fields', () => {
    server.logger.info('Server line')

    expect(ecsLog.lines()).toEqual([
      ecsLine({ level: 'info', message: 'Server line' })
    ])
  })
})
