import { spawn } from 'node:child_process'
import { createServer } from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  ecsLine,
  reasonsCdpWouldNotKeepTheLine
} from '#/test-helpers/ecs-log-lines.js'

const repoRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..'
)

const OVERRIDES = {
  UPSTREAM_TRADE_IMPORTS_INS_FRONTEND_URL: 'http://localhost:3002',
  UPSTREAM_TRADE_IMPORTS_INS_ADMINISTRATION_URL: 'http://localhost:3005'
}

const runningChildren = new Set()

afterEach(() => {
  for (const child of runningChildren) {
    child.kill('SIGKILL')
  }
  runningChildren.clear()
})

const runProxyProcess = (variables) =>
  new Promise((resolve) => {
    const {
      UPSTREAM_TRADE_IMPORTS_INS_FRONTEND_URL: _frontend,
      UPSTREAM_TRADE_IMPORTS_INS_ADMINISTRATION_URL: _administration,
      ...inherited
    } = process.env
    const child = spawn(process.execPath, ['src/index.js'], {
      cwd: repoRoot,
      env: {
        ...inherited,
        NODE_ENV: 'test',
        LOG_ENABLED: 'true',
        LOG_FORMAT: 'ecs',
        PORT: '0',
        ...variables
      }
    })
    runningChildren.add(child)
    const deadline = setTimeout(() => child.kill('SIGKILL'), 10_000)
    let output = ''
    child.stdout.on('data', (chunk) => {
      output += chunk
      if (output.includes('"Server started successfully"')) {
        child.kill('SIGKILL')
      }
    })
    child.on('close', (exitCode) => {
      clearTimeout(deadline)
      runningChildren.delete(child)
      resolve({
        exitCode,
        lines: output.split('\n').filter((line) => line.startsWith('{'))
      })
    })
  })

const failureLinesOf = (lines) =>
  lines
    .map((line) => JSON.parse(line))
    .filter(({ message }) => message === 'Server failed to start')

const portHeldOpen = () =>
  new Promise((resolve) => {
    const holder = createServer()
    holder.listen(0, '0.0.0.0', () => resolve(holder))
  })

describe('#proxy process start-up', () => {
  test('Should log one whole error line with the reason and where the routing config was refused, then exit with code 1', async () => {
    const { exitCode, lines } = await runProxyProcess({ ENVIRONMENT: 'local' })

    expect({
      exitCode,
      failureLines: failureLinesOf(lines),
      reasonsCdpWouldNotKeepThem: lines.flatMap(reasonsCdpWouldNotKeepTheLine)
    }).toEqual({
      exitCode: 1,
      failureLines: [
        ecsLine({
          level: 'error',
          message: 'Server failed to start',
          fields: {
            event: { reason: 'missing override' },
            tenant: {
              message:
                'environment local, file trade-imports-ins-frontend.json, locationPath /administration, service trade-imports-ins-administration, variable UPSTREAM_TRADE_IMPORTS_INS_ADMINISTRATION_URL'
            },
            error: {
              type: 'RoutingConfigError',
              message: 'Routing config refused: missing override',
              stack_trace: expect.stringMatching(/^RoutingConfigError: /)
            }
          }
        })
      ],
      reasonsCdpWouldNotKeepThem: []
    })
  })

  test('Should log one whole error line with the error alone, and no event or tenant fields, when the port is taken, then exit with code 1', async () => {
    const holder = await portHeldOpen()
    try {
      const { exitCode, lines } = await runProxyProcess({
        ...OVERRIDES,
        ENVIRONMENT: 'local',
        PORT: String(holder.address().port)
      })

      expect({
        exitCode,
        failureLines: failureLinesOf(lines),
        reasonsCdpWouldNotKeepThem: lines.flatMap(reasonsCdpWouldNotKeepTheLine)
      }).toEqual({
        exitCode: 1,
        failureLines: [
          ecsLine({
            level: 'error',
            message: 'Server failed to start',
            fields: {
              error: {
                type: 'Error',
                message: `listen EADDRINUSE: address already in use 0.0.0.0:${holder.address().port}`,
                code: 'EADDRINUSE',
                stack_trace: expect.stringMatching(/^Error: /)
              }
            }
          })
        ],
        reasonsCdpWouldNotKeepThem: []
      })
    } finally {
      holder.close()
    }
  })

  test('Should log one error line naming the setting when a setting is invalid, then exit with code 1', async () => {
    const { exitCode, lines } = await runProxyProcess({
      ...OVERRIDES,
      ENVIRONMENT: 'not-an-environment'
    })

    const failureLines = failureLinesOf(lines)
    expect({
      exitCode,
      failureLines: failureLines.map((line) => ({
        level: line['log.level'],
        errorType: line.error?.type,
        namesTheSetting: line.error?.message.startsWith('cdpEnvironment:')
      })),
      reasonsCdpWouldNotKeepThem: lines.flatMap(reasonsCdpWouldNotKeepTheLine)
    }).toEqual({
      exitCode: 1,
      failureLines: [
        { level: 'error', errorType: 'Error', namesTheSetting: true }
      ],
      reasonsCdpWouldNotKeepThem: []
    })
  })
})
