import { vi } from 'vitest'

import hapi from '@hapi/hapi'
import { statusCodes } from '../constants/status-codes.js'
import { config } from '#/config/config.js'
import { ecsLine, recordEcsLogLines } from '#/test-helpers/ecs-log-lines.js'

describe('#startServer', () => {
  const originalPort = config.get('port')
  let createServerSpy
  let hapiServerSpy
  let startServerImport
  let createServerImport

  beforeAll(async () => {
    config.set('port', 3097)

    createServerImport = await import('../../server.js')
    startServerImport = await import('./start-server.js')

    createServerSpy = vi.spyOn(createServerImport, 'createServer')
    hapiServerSpy = vi.spyOn(hapi, 'server')
  })

  afterAll(() => {
    config.set('port', originalPort)
  })

  describe('When server starts', () => {
    let server

    afterAll(async () => {
      await server.stop({ timeout: 0 })
    })

    test('Should start up server as expected', async () => {
      server = await startServerImport.startServer()

      expect(createServerSpy).toHaveBeenCalled()
      expect(hapiServerSpy).toHaveBeenCalled()

      const { result, statusCode } = await server.inject({
        method: 'GET',
        url: '/health'
      })

      expect(result).toEqual({ message: 'success' })
      expect(statusCode).toBe(statusCodes.ok)
    })
  })

  describe('When the start is logged', () => {
    const ecsLog = recordEcsLogLines()

    test('Should log one start line with the port it listens on in tenant.message', async () => {
      const server = await startServerImport.startServer()
      await server.stop({ timeout: 0 })

      expect(ecsLog.linesWithMessage('Server started successfully')).toEqual([
        ecsLine({
          level: 'info',
          message: 'Server started successfully',
          fields: { tenant: { message: 'port 3097' } }
        })
      ])
      expect(
        ecsLog.linesWithMessage('Frontend is available on localhost')
      ).toEqual([])
    })
  })

  describe('When server start fails', () => {
    test('Should log failed startup message', async () => {
      createServerSpy.mockRejectedValue(new Error('Server failed to start'))

      await expect(startServerImport.startServer()).rejects.toThrow(
        'Server failed to start'
      )
    })
  })
})
