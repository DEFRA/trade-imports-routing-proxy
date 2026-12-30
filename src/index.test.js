import { spawn } from 'node:child_process'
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
    let output = ''
    child.stdout.on('data', (chunk) => {
      output += chunk
    })
    child.on('close', (exitCode) => {
      resolve({
        exitCode,
        lines: output.split('\n').filter((line) => line.startsWith('{'))
      })
    })
  })

describe('#proxy process start-up', () => {
  test('Should log one whole error line with the reason and where the routing config was refused, then exit with code 1', async () => {
    const { exitCode, lines } = await runProxyProcess({ ENVIRONMENT: 'local' })

    const failureLines = lines
      .map((line) => JSON.parse(line))
      .filter(({ message }) => message === 'Server failed to start')
    expect({
      exitCode,
      failureLines,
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
})
