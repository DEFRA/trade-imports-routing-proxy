import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { config } from '#/config/config.js'
import { statusCodes } from '#/server/common/constants/status-codes.js'
import {
  INS_FRONTEND,
  headingOf,
  useRoutedProxy
} from '#/test-helpers/routing-proxy.js'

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

  beforeAll(async () => {
    config.set('root', await rootWithBuiltStylesheet())
  })

  afterAll(() => {
    config.set('root', originalRoot)
  })

  const routing = useRoutedProxy({ upstreams: { [INS_FRONTEND]: {} } })

  test('Should answer GET for a built asset under /nginx-error-assets/ with the file', async () => {
    const { statusCode, payload } = await routing.proxy.inject({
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
      const { statusCode, payload } = await routing.proxy.inject({
        method,
        url
      })

      expect({
        statusCode,
        heading: headingOf(payload),
        received: routing.upstreams[INS_FRONTEND].received
      }).toEqual({
        statusCode: statusCodes.notFound,
        heading: 'Sorry, this service is not found',
        received: []
      })
    }
  )

  test('Should answer GET /nginx-error-assets/ with 403, as nginx answers a folder with no index, reaching no upstream', async () => {
    const { statusCode } = await routing.proxy.inject({
      method: 'GET',
      url: '/nginx-error-assets/'
    })

    expect({
      statusCode,
      received: routing.upstreams[INS_FRONTEND].received
    }).toEqual({
      statusCode: statusCodes.forbidden,
      received: []
    })
  })
})
