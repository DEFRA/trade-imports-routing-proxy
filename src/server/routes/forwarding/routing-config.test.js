import { config } from '#/config/config.js'
import { refusalOf } from '#/test-helpers/refusal.js'
import {
  INS_FRONTEND,
  routingConfigFolder
} from '#/test-helpers/routing-proxy.js'
import { readRouting } from './routing-config.js'

const FILE = `${INS_FRONTEND}.json`
const OVERRIDES = {
  UPSTREAM_TRADE_IMPORTS_INS_FRONTEND_URL: 'http://ins-frontend:3002',
  UPSTREAM_TRADE_IMPORTS_INS_ADMINISTRATION_URL:
    'http://ins-administration:3005'
}

const administrationLocation = (overrides = {}) => ({
  location_path: '/administration',
  location_upstream: 'trade-imports-ins-administration',
  nginx_location_options: [
    'proxy_set_header X-Forwarded-Prefix /administration'
  ],
  ...overrides
})

const readFiles = async (files, { environment = 'dev', variables = {} } = {}) =>
  readRouting({
    configRoot: await routingConfigFolder(files),
    environment,
    variables
  })

const readNginx = (nginx, { environment = 'local' } = {}) =>
  readFiles(
    { [`${environment}/${FILE}`]: { nginx } },
    { environment, variables: OVERRIDES }
  )

const readCommitted = (environment, variables = {}) =>
  readRouting({
    configRoot: config.get('routing.configRoot'),
    environment,
    variables
  })

const administrationHeadersWith = (host) => [
  ...(host ? [{ name: 'host', value: { literal: host } }] : []),
  { name: 'x-forwarded-prefix', value: { literal: '/administration' } },
  { name: 'x-forwarded-for', value: { variable: 'remote_addr' } },
  { name: 'x-forwarded-proto', value: { variable: 'scheme' } },
  { name: 'x-forwarded-host', value: { variable: 'http_host' } }
]

describe('#readRouting the committed files', () => {
  test('Should read local as ins-frontend by default and /administration to ins-administration at their overrides, with no Host set for the location', () => {
    expect(readCommitted('local', OVERRIDES)).toEqual({
      defaultBackend: {
        service: 'trade-imports-ins-frontend',
        address: 'http://ins-frontend:3002'
      },
      locations: [
        {
          path: '/administration',
          service: 'trade-imports-ins-administration',
          address: 'http://ins-administration:3005',
          headers: administrationHeadersWith(null),
          readTimeoutMs: undefined
        }
      ]
    })
  })

  test.each(['dev', 'test'])(
    "Should read %s as ins-frontend by default and /administration to ins-administration, at their derived addresses, with the location's own cdp-int Host",
    (environment) => {
      expect(readCommitted(environment)).toEqual({
        defaultBackend: {
          service: 'trade-imports-ins-frontend',
          address: `https://trade-imports-ins-frontend.${environment}.cdp-int.defra.cloud`
        },
        locations: [
          {
            path: '/administration',
            service: 'trade-imports-ins-administration',
            address: `https://trade-imports-ins-administration.${environment}.cdp-int.defra.cloud`,
            headers: administrationHeadersWith(
              `trade-imports-ins-administration.${environment}.cdp-int.defra.cloud`
            ),
            readTimeoutMs: undefined
          }
        ]
      })
    }
  )

  test.each(['perf-test', 'ext-test', 'prod', 'infra-dev', 'management'])(
    'Should read %s as no default backend and no locations',
    (environment) => {
      expect(readCommitted(environment)).toEqual({
        defaultBackend: null,
        locations: []
      })
    }
  )
})

describe('#readRouting a file', () => {
  test('Should read a second location in the file as a second route, in file order', async () => {
    const routing = await readNginx(
      {
        additional_locations: [
          administrationLocation(),
          {
            location_path: '/gbn-ag',
            location_upstream: 'trade-imports-animals-frontend',
            nginx_location_options: ['proxy_read_timeout 20s']
          }
        ]
      },
      { environment: 'dev' }
    )

    expect(
      routing.locations.map(({ path, service, address, readTimeoutMs }) => ({
        path,
        service,
        address,
        readTimeoutMs
      }))
    ).toEqual([
      {
        path: '/administration',
        service: 'trade-imports-ins-administration',
        address: 'http://ins-administration:3005',
        readTimeoutMs: undefined
      },
      {
        path: '/gbn-ag',
        service: 'trade-imports-animals-frontend',
        address:
          'https://trade-imports-animals-frontend.dev.cdp-int.defra.cloud',
        readTimeoutMs: 20_000
      }
    ])
  })

  test('Should read null wherever the tenant model allows it as if the key were absent', async () => {
    const routing = await readNginx({
      additional_paths: null,
      additional_locations: [
        administrationLocation({ nginx_location_options: null })
      ],
      server_options: null,
      vanity_urls: null,
      no_default_backend: null,
      rate_limit_zone: null,
      rate_limit_burst: null
    })

    expect(routing).toEqual({
      defaultBackend: {
        service: 'trade-imports-ins-frontend',
        address: 'http://ins-frontend:3002'
      },
      locations: [
        {
          path: '/administration',
          service: 'trade-imports-ins-administration',
          address: 'http://ins-administration:3005',
          headers: [],
          readTimeoutMs: undefined
        }
      ]
    })
  })

  test('Should read an empty nginx object as the default backend alone', async () => {
    expect(await readNginx({})).toEqual({
      defaultBackend: {
        service: 'trade-imports-ins-frontend',
        address: 'http://ins-frontend:3002'
      },
      locations: []
    })
  })

  test('Should read additional_locations set to null as the default backend alone', async () => {
    expect(await readNginx({ additional_locations: null })).toEqual({
      defaultBackend: {
        service: 'trade-imports-ins-frontend',
        address: 'http://ins-frontend:3002'
      },
      locations: []
    })
  })

  test.each(['/health-checks', '/healthz', '/admin_v2/next-1', '/health/next'])(
    'Should accept the location path %j',
    async (locationPath) => {
      const routing = await readNginx({
        additional_locations: [
          administrationLocation({ location_path: locationPath })
        ]
      })

      expect(routing.locations.map(({ path }) => path)).toEqual([locationPath])
    }
  )
})

describe('#readRouting refusals', () => {
  test('Should refuse an environment with no folder as a missing file, naming the environment', async () => {
    expect(await refusalOf(() => readFiles({}))).toEqual({
      reason: 'missing file',
      details: { environment: 'dev' }
    })
  })

  test("Should refuse an environment folder that cannot be read as an unreadable folder, keeping the file system's error as its cause", async () => {
    const error = await readFiles({ dev: 'a file, not a folder' }).catch(
      (refusal) => refusal
    )

    expect({
      reason: error.reason,
      details: error.details,
      causeCode: error.cause?.code
    }).toEqual({
      reason: 'unreadable folder',
      details: { environment: 'dev' },
      causeCode: 'ENOTDIR'
    })
  })

  test.each([
    [{ 'dev/README.md': 'notes' }, 'missing file'],
    [
      {
        [`dev/${FILE}`]: { nginx: {} },
        'dev/trade-imports-ins-administration.json': { nginx: {} }
      },
      'more than one file'
    ]
  ])(
    'Should refuse the folder %j as %s, naming the environment',
    async (files, reason) => {
      expect(await refusalOf(() => readFiles(files))).toEqual({
        reason,
        details: { environment: 'dev' }
      })
    }
  )

  test("Should refuse a file that is not JSON as an unreadable file, naming the environment and file and keeping the JSON parser's error as its cause", async () => {
    const error = await readFiles({ [`dev/${FILE}`]: '{ "nginx": ' }).catch(
      (refusal) => refusal
    )

    expect({
      reason: error.reason,
      details: error.details,
      cause: error.cause
    }).toEqual({
      reason: 'unreadable file',
      details: { environment: 'dev', file: FILE },
      cause: expect.any(SyntaxError)
    })
  })

  test.each([
    [{ nginx: {}, zone: 'public' }, 'zone'],
    [{ nginx: { proxy_buffering: false } }, 'nginx.proxy_buffering'],
    [
      {
        nginx: {
          additional_locations: [
            administrationLocation({ strip_prefix: false })
          ]
        }
      },
      'nginx.additional_locations.0.strip_prefix'
    ]
  ])(
    'Should refuse %j as an unknown key, naming %s and the file',
    async (content, key) => {
      expect(
        await refusalOf(() => readFiles({ [`dev/${FILE}`]: content }))
      ).toEqual({
        reason: 'unknown key',
        details: { environment: 'dev', file: FILE, key }
      })
    }
  )

  test.each([
    [{}, 'nginx'],
    [
      { nginx: { block_direct_vpn_access: null } },
      'nginx.block_direct_vpn_access'
    ],
    [{ nginx: { json_errors: null } }, 'nginx.json_errors'],
    [{ nginx: { no_default_backend: 'true' } }, 'nginx.no_default_backend'],
    [{ nginx: { rate_limit_zone: 'extreme' } }, 'nginx.rate_limit_zone'],
    [
      { nginx: { additional_locations: [{ location_path: '/x' }] } },
      'nginx.additional_locations.0.location_upstream'
    ]
  ])(
    'Should refuse %j as an invalid value, naming %s',
    async (content, key) => {
      expect(
        await refusalOf(() => readFiles({ [`dev/${FILE}`]: content }))
      ).toEqual({
        reason: 'invalid value',
        details: { environment: 'dev', file: FILE, key }
      })
    }
  )

  test.each([
    ['additional_paths', ['/extra']],
    ['server_options', ['client_max_body_size 10m']],
    ['vanity_urls', [{ domain_name: 'ins.service.gov.uk' }]],
    ['block_direct_vpn_access', true],
    ['json_errors', true],
    ['rate_limit_zone', 'high'],
    ['rate_limit_burst', 100]
  ])(
    'Should refuse %s set to %j as an unsupported key, naming it',
    async (key, value) => {
      expect(
        await refusalOf(() =>
          readNginx({ [key]: value }, { environment: 'dev' })
        )
      ).toEqual({
        reason: 'unsupported key',
        details: { environment: 'dev', file: FILE, key }
      })
    }
  )

  test.each([
    'administration',
    '/administration/',
    '/',
    '//administration',
    '/admin/../auth',
    '/admin/.hidden',
    '/admin?x=1',
    '/admin#top',
    '/admin\\next',
    '/admin%2Fnext',
    '/admin/*',
    '/admin/{id}',
    '/admin~old',
    '/health',
    '/upload-and-scan',
    '/upload-and-scanner',
    '/nginx-error-assets'
  ])(
    'Should refuse the location path %j as a bad location path, naming it',
    async (locationPath) => {
      expect(
        await refusalOf(() =>
          readNginx({
            additional_locations: [
              administrationLocation({ location_path: locationPath })
            ]
          })
        )
      ).toEqual({
        reason: 'bad location path',
        details: { environment: 'local', file: FILE, locationPath }
      })
    }
  )

  test('Should refuse two location paths alike ignoring case as a duplicate path, naming the second', async () => {
    expect(
      await refusalOf(() =>
        readNginx({
          additional_locations: [
            administrationLocation(),
            administrationLocation({ location_path: '/Administration' })
          ]
        })
      )
    ).toEqual({
      reason: 'duplicate path',
      details: {
        environment: 'local',
        file: FILE,
        locationPath: '/Administration'
      }
    })
  })

  test.each(['Trade-Imports', 'trade_imports', 'trade-imports-', 'a.b'])(
    'Should refuse the location upstream %j as a bad upstream, naming it and the location',
    async (service) => {
      expect(
        await refusalOf(() =>
          readNginx({
            additional_locations: [
              administrationLocation({ location_upstream: service })
            ]
          })
        )
      ).toEqual({
        reason: 'bad upstream',
        details: {
          environment: 'local',
          file: FILE,
          locationPath: '/administration',
          service
        }
      })
    }
  )

  test('Should refuse a file name that is not a service name as a bad upstream, naming it', async () => {
    expect(
      await refusalOf(() =>
        readFiles({ 'dev/Trade_Imports.json': { nginx: {} } })
      )
    ).toEqual({
      reason: 'bad upstream',
      details: {
        environment: 'dev',
        file: 'Trade_Imports.json',
        service: 'Trade_Imports'
      }
    })
  })

  test("Should refuse a location's unsupported option, naming the location and the line", async () => {
    expect(
      await refusalOf(() =>
        readNginx({
          additional_locations: [
            administrationLocation({
              nginx_location_options: ['proxy_redirect / /administration/']
            })
          ]
        })
      )
    ).toEqual({
      reason: 'unsupported option',
      details: {
        environment: 'local',
        file: FILE,
        locationPath: '/administration',
        line: 'proxy_redirect / /administration/'
      }
    })
  })

  test('Should refuse an upstream with no override in local as a missing override, naming the service, variable and location', async () => {
    expect(
      await refusalOf(() =>
        readFiles(
          {
            [`local/${FILE}`]: {
              nginx: { additional_locations: [administrationLocation()] }
            }
          },
          {
            environment: 'local',
            variables: {
              UPSTREAM_TRADE_IMPORTS_INS_FRONTEND_URL:
                'http://ins-frontend:3002'
            }
          }
        )
      )
    ).toEqual({
      reason: 'missing override',
      details: {
        environment: 'local',
        file: FILE,
        locationPath: '/administration',
        service: 'trade-imports-ins-administration',
        variable: 'UPSTREAM_TRADE_IMPORTS_INS_ADMINISTRATION_URL'
      }
    })
  })

  test('Should refuse the default backend with no override in local as a missing override, naming the service and variable', async () => {
    expect(
      await refusalOf(() =>
        readFiles(
          { [`local/${FILE}`]: { nginx: {} } },
          { environment: 'local' }
        )
      )
    ).toEqual({
      reason: 'missing override',
      details: {
        environment: 'local',
        file: FILE,
        service: 'trade-imports-ins-frontend',
        variable: 'UPSTREAM_TRADE_IMPORTS_INS_FRONTEND_URL'
      }
    })
  })
})
