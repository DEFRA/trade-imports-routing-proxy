import hapi from '@hapi/hapi'

const answerOk = (_request, h) => h.response('answered by the upstream')

/**
 * Starts an HTTP server on a free local port that records every request it
 * receives and answers each one through `answer`.
 *
 * @param {object} [options]
 * @param {import('@hapi/hapi').Lifecycle.Method} [options.answer] - builds the
 *   response; by default a 200 with a short text body
 * @returns {Promise<{
 *   url: string,
 *   received: Array<{ method: string, path: string, search: string, headers: Record<string, string>, payload: string | undefined }>,
 *   stop: () => Promise<void>
 * }>} the server's address, the requests received in order, and a stop
 */
export const startRecordingUpstream = async ({ answer = answerOk } = {}) => {
  const received = []
  const upstream = hapi.server({ host: '127.0.0.1', port: 0 })
  upstream.route({
    method: '*',
    path: '/{path*}',
    options: { payload: { parse: false } },
    handler: (request, h) => {
      received.push({
        method: request.method,
        path: request.path,
        search: request.url.search,
        headers: { ...request.headers },
        payload: request.payload?.toString()
      })
      return answer(request, h)
    }
  })
  await upstream.start()
  return {
    url: upstream.info.uri,
    received,
    stop: () => upstream.stop({ timeout: 0 })
  }
}

/**
 * Finds a free local port and closes it again, so a request to it is refused.
 *
 * @returns {Promise<string>} an address nothing answers on
 */
export const unansweredAddress = async () => {
  const { url, stop } = await startRecordingUpstream()
  await stop()
  return url
}
