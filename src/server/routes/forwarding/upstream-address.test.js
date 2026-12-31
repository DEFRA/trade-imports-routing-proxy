import {
  upstreamAddress,
  upstreamOverrideVariable
} from './upstream-address.js'
import { refusalOf } from '#/test-helpers/refusal.js'

describe('#upstreamOverrideVariable', () => {
  test('Should name the override UPSTREAM_ with the service in capitals, hyphens as underscores, and _URL', () => {
    expect(upstreamOverrideVariable('trade-imports-ins-administration')).toBe(
      'UPSTREAM_TRADE_IMPORTS_INS_ADMINISTRATION_URL'
    )
  })
})

describe('#upstreamAddress', () => {
  test.each([
    [
      'trade-imports-ins-frontend',
      'dev',
      'https://trade-imports-ins-frontend.dev.cdp-int.defra.cloud'
    ],
    [
      'trade-imports-ins-administration',
      'dev',
      'https://trade-imports-ins-administration.dev.cdp-int.defra.cloud'
    ],
    [
      'trade-imports-ins-administration',
      'test',
      'https://trade-imports-ins-administration.test.cdp-int.defra.cloud'
    ]
  ])(
    'Should derive %s in %s with no override as %s',
    (service, environment, address) => {
      expect(upstreamAddress(service, environment, {})).toBe(address)
    }
  )

  test.each([
    ['http://ins-frontend:3002/', 'http://ins-frontend:3002'],
    ['https://ins-frontend.example//', 'https://ins-frontend.example']
  ])(
    'Should take the override %s over the derived address as %s, with every trailing slash removed',
    (override, address) => {
      expect(
        upstreamAddress('trade-imports-ins-frontend', 'dev', {
          UPSTREAM_TRADE_IMPORTS_INS_FRONTEND_URL: override
        })
      ).toBe(address)
    }
  )

  test('Should refuse local with no override as a missing override, naming the service and variable', () => {
    expect(
      refusalOf(() =>
        upstreamAddress('trade-imports-ins-frontend', 'local', {})
      )
    ).toEqual({
      reason: 'missing override',
      details: {
        service: 'trade-imports-ins-frontend',
        variable: 'UPSTREAM_TRADE_IMPORTS_INS_FRONTEND_URL'
      }
    })
  })

  test.each(['ins-frontend:3002', 'ftp://ins-frontend', '/relative'])(
    'Should refuse the override %s as a bad override, naming the service and variable',
    (override) => {
      expect(
        refusalOf(() =>
          upstreamAddress('trade-imports-ins-frontend', 'dev', {
            UPSTREAM_TRADE_IMPORTS_INS_FRONTEND_URL: override
          })
        )
      ).toEqual({
        reason: 'bad override',
        details: {
          service: 'trade-imports-ins-frontend',
          variable: 'UPSTREAM_TRADE_IMPORTS_INS_FRONTEND_URL'
        }
      })
    }
  )
})
