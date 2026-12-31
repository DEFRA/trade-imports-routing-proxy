import Boom from '@hapi/boom'
import { load } from 'cheerio'

import { createServer } from '../../server.js'
import { statusCodes } from '../constants/status-codes.js'
import {
  ecsError,
  ecsHttpRequest,
  ecsLine,
  recordCdpCheckedLines
} from '#/test-helpers/ecs-log-lines.js'

const pageShown = (payload) => {
  const $ = load(payload)
  return {
    title: $('head > title').text().trim(),
    serviceName: $('.govuk-service-navigation__service-name').text().trim(),
    heading: $('h1').text().trim(),
    paragraphs: $('main p.govuk-body')
      .map((_, paragraph) => $(paragraph).text().trim())
      .get(),
    footerLinks: $('.govuk-footer__inline-list a')
      .map((_, link) => ({
        text: $(link).text().trim(),
        href: $(link).attr('href')
      }))
      .get()
  }
}

const govukFooterLinks = [
  { text: 'Privacy', href: 'https://www.gov.uk/help/privacy-notice' },
  { text: 'Cookies', href: 'https://www.gov.uk/help/cookies' },
  {
    text: 'Accessibility statement',
    href: 'https://www.gov.uk/help/accessibility-statement'
  }
]

const problemWithServicePage = {
  title: 'Sorry, there is a problem with the service',
  serviceName: '',
  heading: 'Sorry, there is a problem with the service',
  paragraphs: ['Try again later.'],
  footerLinks: govukFooterLinks
}

describe('#catchAll', () => {
  const ecsLog = recordCdpCheckedLines()
  const failure = new Error('Mock error')
  let server

  beforeAll(async () => {
    server = await createServer()
    server.route({
      method: 'GET',
      path: '/fails/{status}',
      handler: (request) => {
        const status = Number(request.params.status)
        if (status === statusCodes.internalServerError) {
          throw failure
        }
        throw new Boom.Boom('Mock error', { statusCode: status })
      }
    })
    await server.initialize()
  })

  afterAll(async () => {
    await server.stop({ timeout: 0 })
  })

  const pageFor = async (status) => {
    const { statusCode, payload } = await server.inject({
      method: 'GET',
      url: `/fails/${status}`,
      headers: { 'x-cdp-request-id': 'trace-1' }
    })
    return { statusCode, page: pageShown(payload) }
  }

  test("Should answer 404 with CDP's service-not-found page", async () => {
    expect(await pageFor(statusCodes.notFound)).toEqual({
      statusCode: statusCodes.notFound,
      page: {
        title: 'Service Not Found',
        serviceName: 'Service Not Found',
        heading: 'Sorry, this service is not found',
        paragraphs: [
          'If you typed the web address, check it is correct.',
          'If you pasted the web address, check you copied the entire address.'
        ],
        footerLinks: govukFooterLinks
      }
    })
    expect(ecsLog.linesWithMessage('Request failed')).toEqual([])
  })

  test.each([statusCodes.badGateway, statusCodes.gatewayTimeout])(
    "Should answer %i with CDP's problem-with-service page and log the failure",
    async (status) => {
      expect(await pageFor(status)).toEqual({
        statusCode: status,
        page: problemWithServicePage
      })
      expect(ecsLog.linesWithMessage('Request failed')).toEqual([
        ecsLine({
          level: 'error',
          message: 'Request failed',
          fields: {
            trace: { id: 'trace-1' },
            url: { path: `/fails/${status}` },
            http: {
              request: ecsHttpRequest(),
              response: { status_code: status }
            },
            error: expect.objectContaining({ type: 'Error' })
          }
        })
      ])
    }
  )

  test.each([
    [statusCodes.forbidden, 'Forbidden'],
    [statusCodes.unauthorized, 'Unauthorized'],
    [statusCodes.badRequest, 'Bad Request'],
    [statusCodes.imATeapot, 'Something went wrong']
  ])(
    'Should answer %i with the generic page headed by the status and saying %s',
    async (status, message) => {
      expect(await pageFor(status)).toEqual({
        statusCode: status,
        page: {
          title: message,
          serviceName: '',
          heading: String(status),
          paragraphs: [message],
          footerLinks: govukFooterLinks
        }
      })
    }
  )

  test('Should answer a failure in the proxy itself with the generic page and log one whole error line with the trace id, the request fields, the status and the error', async () => {
    expect(await pageFor(statusCodes.internalServerError)).toEqual({
      statusCode: statusCodes.internalServerError,
      page: {
        title: 'Something went wrong',
        serviceName: '',
        heading: String(statusCodes.internalServerError),
        paragraphs: ['Something went wrong'],
        footerLinks: govukFooterLinks
      }
    })
    expect(ecsLog.linesWithMessage('Request failed')).toEqual([
      ecsLine({
        level: 'error',
        message: 'Request failed',
        fields: {
          trace: { id: 'trace-1' },
          url: { path: '/fails/500' },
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
