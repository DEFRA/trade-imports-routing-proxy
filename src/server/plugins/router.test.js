import Hapi from '@hapi/hapi'

import { router } from './router.js'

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
})
