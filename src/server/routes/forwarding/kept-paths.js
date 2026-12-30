import { config } from '#/config/config.js'

/** The path the error pages' assets are served under, with no trailing `/`. */
export const errorAssetsFolder = config.get('assetPath')

/**
 * The path prefixes CDP's nginx keeps for itself, which never reach an
 * upstream. Each is a plain string prefix, as nginx matches a prefix
 * location: `/upload-and-scan` keeps `/upload-and-scanner` too.
 */
export const keptPathPrefixes = [
  '/upload-and-scan',
  '/problem-with-service.html',
  '/service-not-found.html',
  `${errorAssetsFolder}/`
]

/** The exact path the proxy answers itself for CDP's health check. */
export const healthPath = '/health'

/**
 * @param {string} path - a request path
 * @returns {boolean} whether nginx would keep the path for itself
 */
export const isKeptPath = (path) =>
  keptPathPrefixes.some((prefix) => path.startsWith(prefix))
