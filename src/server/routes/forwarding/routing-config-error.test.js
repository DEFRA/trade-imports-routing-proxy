import { RoutingConfigError } from './routing-config-error.js'

describe('#RoutingConfigError', () => {
  test('Should give the reason as event.reason and the details as tenant.message in its log fields', () => {
    const error = new RoutingConfigError('unsupported option', {
      file: 'trade-imports-ins-frontend.json',
      line: 'proxy_buffering off'
    })

    expect(error.logFields()).toEqual({
      event: { reason: 'unsupported option' },
      tenant: {
        message:
          'file trade-imports-ins-frontend.json, line proxy_buffering off'
      }
    })
  })

  test('Should give only the reason in its log fields when it has no details', () => {
    expect(new RoutingConfigError('no config folder').logFields()).toEqual({
      event: { reason: 'no config folder' }
    })
  })
})
