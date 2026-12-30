import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { config } from '#/config/config.js'
import { createServer } from '#/server/server.js'
import { statusCodes } from '#/server/common/constants/status-codes.js'
import { startRecordingUpstream } from '#/test-helpers/recording-upstream.js'
import { useRoutingSettings } from '#/test-helpers/routing-proxy.js'

const STYLESHEET = 'body { margin: 0 }'

const rootWithBuiltStylesheet = async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'proxy-root-'))
  await mkdir(path.join(root, '.public/stylesheets'), { recursive: true })
  await writeFile(
    path.join(root, '.public/stylesheets/application.css'),
    STYLESHEET
  )
  return root
}

describe('#serveStaticFiles', () => {
  const originalRoot = config.get('root')
  let server
  let insFrontend
  let restoreRouting

  beforeAll(async () => {
    insFrontend = await startRecordingUpstream()
    restoreRouting = useRoutingSettings({
      upstreams: { 'trade-imports-ins-frontend': insFrontend.url }
    })
    config.set('root', await rootWithBuiltStylesheet())
    server = await createServer()
    await server.initialize()
  })

  afterAll(async () => {
    await server.stop({ timeout: 0 })
    await insFrontend.stop()
    config.set('root', originalRoot)
    restoreRouting()
  })

  beforeEach(() => {
    insFrontend.received.length = 0
  })

  test('Should answer GET for a built asset under /nginx-error-assets/ with the file', async () => {
    const { statusCode, payload } = await server.inject({
      method: 'GET',
      url: '/nginx-error-assets/stylesheets/application.css'
    })

    expect({ statusCode, payload }).toEqual({
      statusCode: statusCodes.ok,
      payload: STYLESHEET
    })
  })

  test.each([
    ['GET', '/nginx-error-assets/stylesheets/missing.css'],
    ['POST', '/nginx-error-assets/stylesheets/application.css'],
    ['DELETE', '/nginx-error-assets/stylesheets/missing.css']
  ])(
    'Should answer %s %s with the not-found page and 404, reaching no upstream',
    async (method, url) => {
      const { statusCode, payload } = await server.inject({ method, url })

      expect({
        statusCode,
        heading: /<h1[^>]*>([^<]*)<\/h1>/.exec(payload)?.[1],
        received: insFrontend.received
      }).toEqual({
        statusCode: statusCodes.notFound,
        heading: 'Sorry, this service is not found',
        received: []
      })
    }
  )

  test('Should answer GET /nginx-error-assets/ with 403, as nginx answers a folder with no index, reaching no upstream', async () => {
    const { statusCode } = await server.inject({
      method: 'GET',
      url: '/nginx-error-assets/'
    })

    expect({ statusCode, received: insFrontend.received }).toEqual({
      statusCode: statusCodes.forbidden,
      received: []
    })
  })
})
