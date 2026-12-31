import path from 'node:path'
import { readFileSync } from 'node:fs'

import { config } from '#/config/config.js'
import { createLogger } from '#/server/common/helpers/logging/logger.js'
import { tenantFields } from '#/server/common/helpers/logging/log-fields.js'
import { errorAssetsFolder } from '#/server/routes/forwarding/kept-paths.js'

const logger = createLogger()
const manifestPath = path.join(
  config.get('root'),
  '.public/.vite/manifest.json'
)

let viteManifest

export function context() {
  if (config.get('isProduction') && !viteManifest) {
    try {
      viteManifest = JSON.parse(readFileSync(manifestPath, 'utf-8'))
    } catch (error) {
      logger.error(
        {
          err: error,
          ...tenantFields({ manifestPath })
        },
        'Asset manifest could not be read, falling back to unhashed asset paths'
      )
    }
  }

  return {
    assetPath: `${errorAssetsFolder}/assets`,
    getAssetPath(asset) {
      if (!config.get('isProduction')) {
        return `${errorAssetsFolder}/${asset}`
      }

      const viteAssetPath = viteManifest?.[asset]?.file
      return `${errorAssetsFolder}/${viteAssetPath ?? asset}`
    }
  }
}
