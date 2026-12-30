import Hapi from '@hapi/hapi'

import { router } from './router.js'
import { errorAssetsFolder } from '../routes/forwarding/kept-paths.js'
import { config } from '#/config/config.js'

vi.mock('vite', () => ({
  createServer: async () => ({
    middlewares: (request, response, next) => next()
  })
}))

describe('#router', () => {
  test('Should fail to register when the static files cannot be registered', async () => {
    const server = Hapi.server()
    server.route({
      method: 'GET',
      path: '/nginx-error-assets/{param*}',
      handler: () => null
    })

    await expect(server.register(router)).rejects.toThrow(
      'New route /nginx-error-assets/{param*} conflicts with existing /nginx-error-assets/{param*}'
    )
  })

  describe('In development', () => {
    beforeEach(() => {
      config.set('isTest', false)
    })

    afterEach(() => {
      config.set('isTest', true)
    })

    test.each(['GET', 'HEAD', 'POST', 'DELETE'])(
      'Should route a %s of the bare error-assets folder by the forwarding routes, not the vite middleware',
      async (method) => {
        const server = Hapi.server()
        await server.register(router)

        expect(server.match(method, errorAssetsFolder).path).toBe(
          errorAssetsFolder
        )
        expect(server.match(method, `${errorAssetsFolder}/app.css`).path).toBe(
          `${errorAssetsFolder}/{param*}`
        )
      }
    )
  })
})
