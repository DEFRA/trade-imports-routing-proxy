import { randomBytes } from 'node:crypto'

const pluginName = 'content-security-policy'

const newNonce = () => randomBytes(16).toString('hex')

const policyWith = (nonce) =>
  [
    "base-uri 'self'",
    "connect-src 'self' wss data: https://www.google.com https://*.google-analytics.com https://*.analytics.google.com https://*.googletagmanager.com",
    "default-src 'self'",
    "font-src 'self' data:",
    "form-action 'self'",
    "frame-ancestors 'none'",
    'frame-src https://www.googletagmanager.com',
    "img-src 'self' data:",
    "manifest-src 'self'",
    "media-src 'self'",
    "object-src 'none'",
    `script-src 'self' 'sha256-GUQ5ad8JK5KmEWmROf3LZd9ge94daqNvd8xy9YS1iDw=' https://*.googletagmanager.com https://*.google-analytics.com 'nonce-${nonce}'`,
    "style-src 'self'",
    "worker-src 'self'"
  ].join(';')

const isOptedOut = (request) =>
  request.method === 'options' ||
  request.route.settings.plugins[pluginName] === false

const headersOf = (response) =>
  response.isBoom ? response.output.headers : response.headers

const mayHoldHtml = (response) => {
  const contentType = headersOf(response)['content-type']
  return !contentType || contentType === 'text/html'
}

const attachNonce = (request, h) => {
  if (!isOptedOut(request)) {
    request.plugins[pluginName] = { nonce: newNonce() }
  }
  return h.continue
}

const setPolicyOnHtmlResponses = (request, h) => {
  const { response } = request
  if (isOptedOut(request) || !mayHoldHtml(response)) {
    return h.continue
  }
  const nonce = request.plugins[pluginName]?.nonce ?? newNonce()
  headersOf(response)['Content-Security-Policy'] = policyWith(nonce)
  if (response.variety === 'view') {
    response.source.context = { nonce, ...response.source.context }
  }
  return h.continue
}

/**
 * Sets the service's Content-Security-Policy header, with a fresh script
 * nonce, on every response that is HTML or has no content type yet, apart
 * from OPTIONS requests and routes whose `plugins` set
 * `'content-security-policy': false`. A rendered view gets the nonce as
 * `nonce`.
 * @satisfies {import('@hapi/hapi').Plugin}
 */
const contentSecurityPolicy = {
  plugin: {
    name: pluginName,
    register(server) {
      server.ext('onPreHandler', attachNonce)
      server.ext('onPreResponse', setPolicyOnHtmlResponses)
    }
  }
}

export { contentSecurityPolicy }
