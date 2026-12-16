import hapi from '@hapi/hapi'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'

import { requestLogger } from './request-logger.js'
import {
  ECS_PLATFORM_FIELDS,
  ecsError,
  ecsHttpRequest,
  ecsRequestFields,
  recordEcsLogLines
} from '#/test-helpers/ecs-log-lines.js'

const isLeftOutOfTheRequestLog = (path) =>
  requestLogger.options.ignoreFunc(undefined, { path })

describe('#requestLogger', () => {
  test.each([
    '/public',
    '/public/stylesheets/application.css',
    '/health',
    '/favicon.ico'
  ])('Should leave %s out of the request log', (path) => {
    expect(isLeftOutOfTheRequestLog(path)).toBe(true)
  })

  test.each(['/', '/auth/sign-in', '/healthcheck', '/notifications'])(
    'Should log %s',
    (path) => {
      expect(isLeftOutOfTheRequestLog(path)).toBe(false)
    }
  )
})

const PAGE_PATH = '/notifications/NOT-26-1'
const PAGE_SHOWN = 'Page shown'
const PAGE_FAILED = 'Page failed'
const INFO = 'info'

describe('#requestLogger lines', () => {
  const ecsLog = recordEcsLogLines()
  let server

  beforeAll(async () => {
    server = hapi.server()
    await server.register(requestLogger)
    server.route([
      {
        method: 'GET',
        path: '/notifications/{reference}',
        handler: (request) => {
          request.logger.info(PAGE_SHOWN)
          return 'ok'
        }
      },
      {
        method: 'POST',
        path: '/notifications/{reference}',
        handler: (request) => {
          request.logger.info(PAGE_SHOWN)
          return 'ok'
        }
      },
      {
        method: 'GET',
        path: '/health',
        handler: (request) => {
          request.logger.info(PAGE_SHOWN)
          return 'ok'
        }
      },
      {
        method: 'GET',
        path: '/public/app.css',
        handler: (request) => {
          request.logger.info(PAGE_SHOWN)
          return 'ok'
        }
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
      {
        ...ECS_PLATFORM_FIELDS,
        'log.level': INFO,
        message: PAGE_SHOWN,
        url: { path: PAGE_PATH },
        ...ecsRequestFields()
      }
    ])
  })

  test('Should write the request method in capitals, so a POST is told from a GET to the same page', async () => {
    await server.inject({ method: 'POST', url: PAGE_PATH })

    expect(ecsLog.linesWithMessage(PAGE_SHOWN)).toEqual([
      {
        ...ECS_PLATFORM_FIELDS,
        'log.level': INFO,
        message: PAGE_SHOWN,
        url: { path: PAGE_PATH },
        ...ecsRequestFields('POST')
      }
    ])
  })

  test('Should write the completed request under a fixed message, with its path, method, id, status and the response time for CDP to rename', async () => {
    await server.inject(PAGE_PATH)

    expect(ecsLog.lines().at(-1)).toEqual({
      ...ECS_PLATFORM_FIELDS,
      'log.level': INFO,
      message: 'Request completed',
      url: { path: PAGE_PATH },
      http: {
        request: ecsHttpRequest(),
        response: { status_code: 200 }
      },
      responseTime: expect.any(Number)
    })
  })

  test('Should write a failed request as an error line under a fixed message with the error, and the completed request with status 500', async () => {
    const requestFailed = 'Request failed'

    await server.inject('/broken')

    expect(ecsLog.levelledMessages()).toEqual([
      { level: 'error', message: requestFailed },
      { level: INFO, message: 'Request completed' }
    ])
    expect(ecsLog.linesWithMessage(requestFailed)).toEqual([
      {
        ...ECS_PLATFORM_FIELDS,
        'log.level': 'error',
        message: requestFailed,
        url: { path: '/broken' },
        ...ecsRequestFields(),
        error: ecsError(new Error(PAGE_FAILED))
      }
    ])
    expect(ecsLog.lines().at(-1).http.response).toEqual({ status_code: 500 })
  })

  test.each(['/health', '/public/app.css'])(
    'Should write no line for a request to %s',
    async (path) => {
      await server.inject(path)

      expect(ecsLog.lines()).toEqual([])
    }
  )

  test('Should write a line on the server logger with no request fields', () => {
    server.logger.info('Server line')

    expect(ecsLog.lines()).toEqual([
      {
        ...ECS_PLATFORM_FIELDS,
        'log.level': INFO,
        message: 'Server line'
      }
    ])
  })
})
