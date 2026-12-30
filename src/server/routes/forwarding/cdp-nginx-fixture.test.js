import { config } from '#/config/config.js'
import { statusCodes } from '#/server/common/constants/status-codes.js'
import { fixtureJson, fixtureText } from '#/test-helpers/fixtures.js'
import { startRecordingUpstream } from '#/test-helpers/recording-upstream.js'
import {
  createProxyWith,
  routingConfigFolder
} from '#/test-helpers/routing-proxy.js'
import { directiveArguments } from './location-options.js'

const BROWSER_HOST = 'test-proxy-service.prod.cdp-int.defra.cloud'
const TRACE_ID = 'trace-fixture-1'

const testProxyService = fixtureJson(
  'cdp-nginx-upstreams/test-proxy-service.json'
)
const expectedConf = fixtureText(
  'cdp-nginx-upstreams/prod.test-proxy-service.public.conf'
)

const proxySetHeaderLinesOf = (conf, locationPath) => {
  const block = conf.split(`location ${locationPath}/ {`)[1].split('}')[0]
  return block
    .split(';')
    .map((line) => line.trim())
    .filter((line) => line.startsWith('proxy_set_header'))
    .map(directiveArguments)
}

const valuesNginxWouldSend = {
  $remote_addr: '127.0.0.1',
  $scheme: 'http',
  $http_host: BROWSER_HOST,
  $cdp_request_id: TRACE_ID
}

const headersNginxWouldSend = Object.fromEntries(
  proxySetHeaderLinesOf(expectedConf, '/test-service').map(
    ([, name, value]) => [
      name.toLowerCase(),
      valuesNginxWouldSend[value] ?? value
    ]
  )
)

const writeFixtureWith = (nginx) =>
  routingConfigFolder({ 'prod/test-proxy-service.json': { nginx } })

describe('#forwarding the cdp-nginx-upstreams test-proxy-service tenant', () => {
  test('Should refuse the tenant as it is, for its vanity URLs', async () => {
    const configRoot = await writeFixtureWith(testProxyService.nginx)

    await expect(
      createProxyWith({ configRoot, environment: 'prod' })
    ).rejects.toMatchObject({
      reason: 'unsupported key',
      details: { key: 'vanity_urls' }
    })
  })

  describe('with its vanity URLs emptied', () => {
    let testService
    let proxy

    beforeAll(async () => {
      testService = await startRecordingUpstream()
      proxy = await createProxyWith({
        configRoot: await writeFixtureWith({
          ...testProxyService.nginx,
          vanity_urls: []
        }),
        environment: 'prod',
        upstreams: { 'test-service': testService.url }
      })
    })

    afterAll(async () => {
      await proxy.stop({ timeout: 0 })
      await testService.stop()
    })

    beforeEach(() => {
      testService.received.length = 0
    })

    test('Should answer / with 404, as its no_default_backend sets, reaching no upstream', async () => {
      const { statusCode } = await proxy.inject({ method: 'GET', url: '/' })

      expect({ statusCode, received: testService.received }).toEqual({
        statusCode: statusCodes.notFound,
        received: []
      })
    })

    test("Should forward /test-service/x as /x with exactly the headers nginx's expected config sets", async () => {
      await proxy.inject({
        method: 'GET',
        url: '/test-service/x',
        headers: {
          host: BROWSER_HOST,
          [config.get('tracing.header')]: TRACE_ID
        }
      })

      const [received] = testService.received
      expect({
        path: received.path,
        headers: Object.fromEntries(
          Object.keys(headersNginxWouldSend).map((name) => [
            name,
            received.headers[name]
          ])
        )
      }).toEqual({ path: '/x', headers: headersNginxWouldSend })
      expect(Object.keys(headersNginxWouldSend)).toEqual([
        'host',
        'x-forwarded-prefix',
        'x-forwarded-for',
        'x-forwarded-proto',
        'x-forwarded-host',
        'x-cdp-request-id'
      ])
    })
  })
})
