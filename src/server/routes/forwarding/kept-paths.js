/** The path the error pages' assets are served under, with no trailing `/`. */
export const errorAssetsFolder = '/nginx-error-assets'

/** The exact path the proxy answers itself for CDP's health check. */
export const healthPath = '/health'

/**
 * @param {string} path - a request path
 * @returns {boolean} whether the path starts with a prefix the proxy answers
 *   itself
 */
export const isKeptPath = (path) =>
  [
    '/upload-and-scan',
    '/problem-with-service.html',
    '/service-not-found.html',
    `${errorAssetsFolder}/`
  ].some((prefix) => path.startsWith(prefix))
