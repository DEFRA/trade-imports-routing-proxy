import { vi } from 'vitest'

import { ecsLine, recordCdpCheckedLines } from '#/test-helpers/ecs-log-lines.js'

const mockReadFileSync = vi.fn()

vi.mock('node:fs', async () => {
  const nodeFs = await import('node:fs')

  return {
    ...nodeFs,
    readFileSync: () => mockReadFileSync()
  }
})
vi.mock(import('#/config/config.js'), async (importOriginal) => {
  const originalModule = await importOriginal()
  return {
    config: {
      get(key) {
        if (key === 'isProduction') return true
        return originalModule.config.get(key)
      }
    }
  }
})

const VITE_MANIFEST = `{
  "application.js": "javascripts/application.js",
  "stylesheets/application.scss": "stylesheets/application.css"
}`

describe('context and cache', () => {
  beforeEach(() => {
    mockReadFileSync.mockReset()
    vi.resetModules()
  })

  describe('#context', () => {
    describe('When Vite manifest file read succeeds', () => {
      let contextImport
      let contextResult

      beforeAll(async () => {
        contextImport = await import('./context.js')
      })

      beforeEach(() => {
        mockReadFileSync.mockReturnValue(VITE_MANIFEST)

        contextResult = contextImport.context()
      })

      test('Should provide the asset path under /nginx-error-assets and the asset path lookup, and nothing else', () => {
        expect(contextResult).toEqual({
          assetPath: '/nginx-error-assets/assets',
          getAssetPath: expect.any(Function)
        })
      })

      describe('With valid asset path', () => {
        test('Should provide expected asset path', () => {
          expect(contextResult.getAssetPath('application.js')).toBe(
            '/nginx-error-assets/application.js'
          )
        })
      })

      describe('With invalid asset path', () => {
        test('Should provide expected asset', () => {
          expect(contextResult.getAssetPath('an-image.png')).toBe(
            '/nginx-error-assets/an-image.png'
          )
        })
      })
    })

    describe('When Vite manifest file read fails', () => {
      const ecsLog = recordCdpCheckedLines({ resetModules: 'beforeAll' })
      let contextImport

      beforeAll(async () => {
        contextImport = await import('./context.js')
      })

      beforeEach(() => {
        mockReadFileSync.mockReturnValue(new Error('File not found'))

        contextImport.context()
      })

      test('Should log that the Vite Manifest file is not available', () => {
        expect(ecsLog.lines()).toEqual([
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
        ])
      })
    })
  })

  describe('#context cache', () => {
    describe('Vite manifest file cache', () => {
      let contextImport

      beforeAll(async () => {
        contextImport = await import('./context.js')
      })

      beforeEach(() => {
        mockReadFileSync.mockReturnValue(VITE_MANIFEST)

        contextImport.context()
      })

      test('Should read file', () => {
        expect(mockReadFileSync).toHaveBeenCalled()
      })

      test('Should use cache', () => {
        expect(mockReadFileSync).not.toHaveBeenCalled()
      })
    })
  })
})
