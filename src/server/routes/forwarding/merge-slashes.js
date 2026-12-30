const REPEATED_SLASHES = /\/{2,}/g

/**
 * An `onRequest` extension that merges each run of `/` in the request's path
 * into one before the request is routed, keeping the query as it came.
 *
 * @type {import('@hapi/hapi').Lifecycle.Method}
 */
export const mergeRepeatedSlashes = (request, h) => {
  const { pathname, search } = request.url
  if (pathname.includes('//')) {
    request.setUrl(`${pathname.replaceAll(REPEATED_SLASHES, '/')}${search}`)
  }
  return h.continue
}
