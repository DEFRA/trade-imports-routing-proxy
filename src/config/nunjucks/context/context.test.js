import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { vi } from 'vitest'

import { ecsLine, recordCdpCheckedLines } from '#/test-helpers/ecs-log-lines.js'

const HASHED_MANIFEST = {
  'javascripts/application.js': { file: 'javascripts/application-abc123.js' }
}

const manifestPathUnder = (root) =>
  path.join(root, '.public', '.vite', 'manifest.json')

const writeManifest = async (root, text) => {
  await mkdir(path.dirname(manifestPathUnder(root)), { recursive: true })
  await writeFile(manifestPathUnder(root), text)
}

const rootWithManifest = async (text) => {
  const root = await mkdtemp(path.join(tmpdir(), 'proxy-root-'))
  await writeManifest(root, text)
  return root
}

const importContextFor = async ({ root, isProduction }) => {
  const { config } = await import('#/config/config.js')
  config.set('root', root)
  config.set('isProduction', isProduction)
  return (await import('./context.js')).context
}

describe('#context in production', () => {
  let root
  let context

  beforeAll(async () => {
    vi.resetModules()
    root = await rootWithManifest(JSON.stringify(HASHED_MANIFEST))
    context = await importContextFor({ root, isProduction: true })
  })

  test('Should provide the asset path under /nginx-error-assets and the asset path lookup, and nothing else', () => {
    expect(context()).toEqual({
      assetPath: '/nginx-error-assets/assets',
      getAssetPath: expect.any(Function)
    })
  })

  test("Should give an asset in the manifest its hashed file's path under /nginx-error-assets", () => {
    expect(context().getAssetPath('javascripts/application.js')).toBe(
      '/nginx-error-assets/javascripts/application-abc123.js'
    )
  })

  test('Should give an asset not in the manifest its own path under /nginx-error-assets', () => {
    expect(context().getAssetPath('an-image.png')).toBe(
      '/nginx-error-assets/an-image.png'
    )
  })

  test('Should keep the manifest it read first though the file changes', async () => {
    context()
    await writeManifest(root, JSON.stringify({}))

    expect(context().getAssetPath('javascripts/application.js')).toBe(
      '/nginx-error-assets/javascripts/application-abc123.js'
    )
  })
})

describe('#context outside production', () => {
  test("Should give an asset its own path under /nginx-error-assets, not the manifest's hashed path", async () => {
    vi.resetModules()
    const context = await importContextFor({
      root: await rootWithManifest(JSON.stringify(HASHED_MANIFEST)),
      isProduction: false
    })

    expect(context().getAssetPath('javascripts/application.js')).toBe(
      '/nginx-error-assets/javascripts/application.js'
    )
  })
})

describe('#context with an unreadable manifest', () => {
  const ecsLog = recordCdpCheckedLines({ resetModules: 'beforeAll' })
  let context

  beforeAll(async () => {
    context = await importContextFor({
      root: await rootWithManifest('not json'),
      isProduction: true
    })
  })

  test('Should log that the manifest could not be read, with the error and the manifest path, and give unhashed paths', () => {
    const assetPath = context().getAssetPath('javascripts/application.js')

    expect({ lines: ecsLog.lines(), assetPath }).toEqual({
      lines: [
        ecsLine({
          level: 'error',
          message:
            'Asset manifest could not be read, falling back to unhashed asset paths',
          fields: {
            error: {
              type: 'SyntaxError',
              message: expect.any(String),
              stack_trace: expect.stringMatching(/^SyntaxError: /)
            },
            tenant: {
              message: expect.stringMatching(
                /^manifestPath \/.+\/\.public\/\.vite\/manifest\.json$/
              )
            }
          }
        })
      ],
      assetPath: '/nginx-error-assets/javascripts/application.js'
    })
  })
})
