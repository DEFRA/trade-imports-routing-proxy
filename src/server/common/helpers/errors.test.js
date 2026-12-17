import { vi } from 'vitest'

import { catchAll } from './errors.js'
import { createServer } from '../../server.js'
import { statusCodes } from '../constants/status-codes.js'
import {
  ecsError,
  ecsHttpRequest,
  ecsLine,
  recordCdpCheckedLines,
  cdpCheckedRecordingLogger
} from '#/test-helpers/ecs-log-lines.js'

describe('#errors', () => {
  let server

  beforeAll(async () => {
    server = await createServer()
    await server.initialize()
  })

  afterAll(async () => {
    await server.stop({ timeout: 0 })
  })

  test('Should provide expected Not Found page', async () => {
    const { result, statusCode } = await server.inject({
      method: 'GET',
      url: '/non-existent-path'
    })

    expect(result).toEqual(
      expect.stringContaining('Page not found | trade-imports-routing-proxy')
    )
    expect(statusCode).toBe(statusCodes.notFound)
  })
})

describe('#catchAll on a running server', () => {
  const ecsLog = recordCdpCheckedLines()
  const failure = new Error('Mock error')
  let server

  beforeAll(async () => {
    server = await createServer()
    server.route({
      method: 'GET',
      path: '/fails',
      handler: () => {
        throw failure
      }
    })
    await server.initialize()
  })

  afterAll(async () => {
    await server.stop({ timeout: 0 })
  })

  test('Should log one whole error line, with the trace id, the request fields, the status and the error, for a request failing with an internal server error', async () => {
    await server.inject({
      method: 'GET',
      url: '/fails',
      headers: { 'x-cdp-request-id': 'trace-1' }
    })

    expect(ecsLog.linesWithMessage('Request failed')).toEqual([
      ecsLine({
        level: 'error',
        message: 'Request failed',
        fields: {
          trace: { id: 'trace-1' },
          url: { path: '/fails' },
          http: {
            request: ecsHttpRequest(),
            response: { status_code: statusCodes.internalServerError }
          },
          error: ecsError(failure)
        }
      })
    ])
  })
})

describe('#catchAll', () => {
  const errorPage = 'error/index'
  const mockRequest = (statusCode) => ({
    response: Object.assign(new Error('Mock error'), {
      isBoom: true,
      output: { statusCode }
    }),
    logger: cdpCheckedRecordingLogger()
  })
  const mockToolkitView = vi.fn()
  const mockToolkitCode = vi.fn()
  const mockToolkit = {
    view: mockToolkitView.mockReturnThis(),
    code: mockToolkitCode.mockReturnThis()
  }

  test('Should provide expected "Not Found" page', () => {
    const request = mockRequest(statusCodes.notFound)

    catchAll(request, mockToolkit)

    expect(request.logger.entries).toEqual([])
    expect(mockToolkitView).toHaveBeenCalledWith(errorPage, {
      pageTitle: 'Page not found',
      heading: statusCodes.notFound,
      message: 'Page not found'
    })
    expect(mockToolkitCode).toHaveBeenCalledWith(statusCodes.notFound)
  })

  test('Should provide expected "Forbidden" page', () => {
    const request = mockRequest(statusCodes.forbidden)

    catchAll(request, mockToolkit)

    expect(request.logger.entries).toEqual([])
    expect(mockToolkitView).toHaveBeenCalledWith(errorPage, {
      pageTitle: 'Forbidden',
      heading: statusCodes.forbidden,
      message: 'Forbidden'
    })
    expect(mockToolkitCode).toHaveBeenCalledWith(statusCodes.forbidden)
  })

  test('Should provide expected "Unauthorized" page', () => {
    const request = mockRequest(statusCodes.unauthorized)

    catchAll(request, mockToolkit)

    expect(request.logger.entries).toEqual([])
    expect(mockToolkitView).toHaveBeenCalledWith(errorPage, {
      pageTitle: 'Unauthorized',
      heading: statusCodes.unauthorized,
      message: 'Unauthorized'
    })
    expect(mockToolkitCode).toHaveBeenCalledWith(statusCodes.unauthorized)
  })

  test('Should provide expected "Bad Request" page', () => {
    const request = mockRequest(statusCodes.badRequest)

    catchAll(request, mockToolkit)

    expect(request.logger.entries).toEqual([])
    expect(mockToolkitView).toHaveBeenCalledWith(errorPage, {
      pageTitle: 'Bad Request',
      heading: statusCodes.badRequest,
      message: 'Bad Request'
    })
    expect(mockToolkitCode).toHaveBeenCalledWith(statusCodes.badRequest)
  })

  test('Should provide expected default page', () => {
    const request = mockRequest(statusCodes.imATeapot)

    catchAll(request, mockToolkit)

    expect(request.logger.entries).toEqual([])
    expect(mockToolkitView).toHaveBeenCalledWith(errorPage, {
      pageTitle: 'Something went wrong',
      heading: statusCodes.imATeapot,
      message: 'Something went wrong'
    })
    expect(mockToolkitCode).toHaveBeenCalledWith(statusCodes.imATeapot)
  })

  test('Should provide expected "Something went wrong" page and log error for internalServerError', () => {
    const request = mockRequest(statusCodes.internalServerError)

    catchAll(request, mockToolkit)

    expect(request.logger.entries).toEqual([
      ecsLine({
        level: 'error',
        message: 'Request failed',
        fields: {
          http: { response: { status_code: statusCodes.internalServerError } },
          error: ecsError(request.response)
        }
      })
    ])
    expect(mockToolkitView).toHaveBeenCalledWith(errorPage, {
      pageTitle: 'Something went wrong',
      heading: statusCodes.internalServerError,
      message: 'Something went wrong'
    })
    expect(mockToolkitCode).toHaveBeenCalledWith(
      statusCodes.internalServerError
    )
  })
})
