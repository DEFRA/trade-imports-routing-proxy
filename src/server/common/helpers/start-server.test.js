import { statusCodes } from '../constants/status-codes.js'
import { config } from '#/config/config.js'
import { ecsLine, recordCdpCheckedLines } from '#/test-helpers/ecs-log-lines.js'
import {
  routingConfigFolder,
  useRoutingSettings
} from '#/test-helpers/routing-proxy.js'

const SERVER_STARTED_MESSAGE = 'Server started successfully'
const SERVER_STOPPED_MESSAGE = 'Server stopped'

describe('#startServer', () => {
  const originalPort = config.get('port')
  let startServerImport

  beforeAll(async () => {
    config.set('port', 3097)

    startServerImport = await import('./start-server.js')
  })

  afterAll(() => {
    config.set('port', originalPort)
  })

  describe('When server starts', () => {
    let server

    afterAll(async () => {
      await server.stop({ timeout: 0 })
    })

    test('Should start a server that answers GET /health with 200 and success', async () => {
      server = await startServerImport.startServer()

      const { result, statusCode } = await server.inject({
        method: 'GET',
        url: '/health'
      })

      expect(result).toEqual({ message: 'success' })
      expect(statusCode).toBe(statusCodes.ok)
    })
  })

  describe('When the start is logged', () => {
    const ecsLog = recordCdpCheckedLines()

    test('Should log one start line with the port it listens on in tenant.message', async () => {
      const server = await startServerImport.startServer()
      await server.stop({ timeout: 0 })

      expect(ecsLog.linesWithMessage(SERVER_STARTED_MESSAGE)).toEqual([
        ecsLine({
          level: 'info',
          message: SERVER_STARTED_MESSAGE,
          fields: { tenant: { message: 'port 3097' } }
        })
      ])
      expect(ecsLog.levelledMessages()).toEqual([
        { level: 'info', message: 'Checking 0 CA certificate configurations' },
        { level: 'info', message: 'Loaded 0 CA certificates' },
        { level: 'info', message: 'Forwarding location to upstream' },
        {
          level: 'info',
          message: 'Forwarding unmatched paths to the default backend'
        },
        { level: 'info', message: SERVER_STARTED_MESSAGE },
        { level: 'info', message: SERVER_STOPPED_MESSAGE }
      ])
    })
  })

  describe('When the server stops', () => {
    const ecsLog = recordCdpCheckedLines()

    test('writes one whole schema-clean line saying so', async () => {
      const server = await startServerImport.startServer()
      await server.stop({ timeout: 0 })

      expect(ecsLog.linesWithMessage(SERVER_STOPPED_MESSAGE)).toEqual([
        ecsLine({ level: 'info', message: SERVER_STOPPED_MESSAGE })
      ])
    })
  })

  describe('When the routing config is refused', () => {
    test('Should reject with the routing config error, naming the check and where', async () => {
      const restore = useRoutingSettings({
        configRoot: await routingConfigFolder({}),
        environment: 'dev'
      })

      try {
        await expect(startServerImport.startServer()).rejects.toMatchObject({
          name: 'RoutingConfigError',
          reason: 'missing file',
          details: { environment: 'dev' }
        })
      } finally {
        restore()
      }
    })
  })
})
