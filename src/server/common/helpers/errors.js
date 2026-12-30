import { statusCodes } from '../constants/status-codes.js'
import { responseStatusFields } from './logging/log-fields.js'

const serviceNotFoundPage = {
  pageTitle: 'Service Not Found',
  serviceName: 'Service Not Found',
  heading: 'Sorry, this service is not found',
  paragraphs: [
    'If you typed the web address, check it is correct.',
    'If you pasted the web address, check you copied the entire address.'
  ]
}

const problemWithServicePage = {
  pageTitle: 'Sorry, there is a problem with the service',
  heading: 'Sorry, there is a problem with the service',
  paragraphs: ['Try again later.']
}

const otherErrorMessage = (statusCode) => {
  switch (statusCode) {
    case statusCodes.forbidden:
      return 'Forbidden'
    case statusCodes.unauthorized:
      return 'Unauthorized'
    case statusCodes.badRequest:
      return 'Bad Request'
    default:
      return 'Something went wrong'
  }
}

function errorPageContent(statusCode) {
  switch (statusCode) {
    case statusCodes.notFound:
      return serviceNotFoundPage
    case statusCodes.badGateway:
    case statusCodes.gatewayTimeout:
      return problemWithServicePage
    default: {
      const message = otherErrorMessage(statusCode)
      return { pageTitle: message, heading: statusCode, paragraphs: [message] }
    }
  }
}

export function catchAll(request, h) {
  const { response } = request

  if (!('isBoom' in response)) {
    return h.continue
  }

  const statusCode = response.output.statusCode

  if (statusCode >= statusCodes.internalServerError) {
    request.logger.error(
      {
        err: response,
        ...responseStatusFields(statusCode)
      },
      'Request failed'
    )
  }

  return h.view('error/index', errorPageContent(statusCode)).code(statusCode)
}
