import { splitDirective, readLocationOptions } from './location-options.js'
import { fixtureJson } from '#/test-helpers/fixtures.js'
import { refusalOf } from '#/test-helpers/refusal.js'

// eslint-disable-next-line no-template-curly-in-string
const BRACED_HTTP_HOST = '${http_host}'

const sjpTestProxyLocations = fixtureJson(
  'cdp-tenant-config/sjp-test-proxy.json'
).nginx.additional_locations

describe('#splitDirective', () => {
  test.each([
    [
      'proxy_set_header X-Forwarded-For   $remote_addr',
      ['proxy_set_header', 'X-Forwarded-For', '$remote_addr']
    ],
    [
      'proxy_set_header\tX-Forwarded-Host \t $http_host',
      ['proxy_set_header', 'X-Forwarded-Host', '$http_host']
    ],
    ['  proxy_read_timeout 30s  ', ['proxy_read_timeout', '30s']],
    [
      'proxy_set_header Accept-Encoding ""',
      ['proxy_set_header', 'Accept-Encoding', '']
    ],
    [
      "proxy_set_header Accept-Encoding ''",
      ['proxy_set_header', 'Accept-Encoding', '']
    ],
    [
      "sub_filter 'href=\"/'   'href=\"/platform-status/'",
      ['sub_filter', 'href="/', 'href="/platform-status/']
    ],
    [
      'proxy_set_header X-Quote "say \\"hello\\""',
      ['proxy_set_header', 'X-Quote', 'say "hello"']
    ],
    [
      "proxy_set_header X-Quote 'it\\'s'",
      ['proxy_set_header', 'X-Quote', "it's"]
    ],
    [
      'proxy_set_header X-Spaced "two words"',
      ['proxy_set_header', 'X-Spaced', 'two words']
    ],
    [
      'proxy_set_header X-Hash foo#bar',
      ['proxy_set_header', 'X-Hash', 'foo#bar']
    ],
    ['proxy_set_header X-Mid a"b"', ['proxy_set_header', 'X-Mid', 'a"b"']],
    [
      `proxy_set_header X-Host ${BRACED_HTTP_HOST}:8080`,
      ['proxy_set_header', 'X-Host', `${BRACED_HTTP_HOST}:8080`]
    ],
    [
      String.raw`proxy_set_header X-Path a\\b`,
      ['proxy_set_header', 'X-Path', 'a\\b']
    ],
    [
      String.raw`proxy_set_header X-Tab "a\tb"`,
      ['proxy_set_header', 'X-Tab', 'a\tb']
    ],
    [
      String.raw`proxy_set_header X-Other a\xb`,
      ['proxy_set_header', 'X-Other', 'a\\xb']
    ]
  ])('Should read %j as nginx does', (line, expected) => {
    expect(splitDirective(line)).toEqual(expected)
  })

  test.each([
    'proxy_set_header Host example;',
    'proxy_set_header Host a;b',
    'location /x { proxy_pass x }',
    'proxy_set_header Host }',
    '# proxy_set_header Host example',
    'proxy_set_header Host #comment',
    'proxy_set_header Host "unclosed',
    'proxy_set_header Host "quoted"trailing',
    'proxy_set_header Host trailing\\',
    '',
    '   '
  ])('Should refuse %j as a bad option, naming the line', (line) => {
    expect(refusalOf(() => splitDirective(line))).toEqual({
      reason: 'bad option',
      details: { line }
    })
  })
})

describe('#readLocationOptions', () => {
  test('Should read each proxy_set_header with its name in lower case, literal values and supported variables, and the read timeout', () => {
    expect(
      readLocationOptions([
        'proxy_set_header Host test-service.prod.cdp-int.defra.cloud',
        'proxy_set_header X-Forwarded-Prefix /manage-recycling-obligations',
        'proxy_set_header X-Forwarded-For   $remote_addr',
        'proxy_set_header X-Forwarded-Proto $scheme',
        'proxy_set_header X-Forwarded-Host  $http_host',
        'proxy_set_header Accept-Encoding ""',
        'proxy_read_timeout 30s'
      ])
    ).toEqual({
      headers: [
        {
          name: 'host',
          value: { literal: 'test-service.prod.cdp-int.defra.cloud' }
        },
        {
          name: 'x-forwarded-prefix',
          value: { literal: '/manage-recycling-obligations' }
        },
        { name: 'x-forwarded-for', value: { variable: 'remote_addr' } },
        { name: 'x-forwarded-proto', value: { variable: 'scheme' } },
        { name: 'x-forwarded-host', value: { variable: 'http_host' } },
        { name: 'accept-encoding', value: { literal: '' } }
      ],
      readTimeoutMs: 30_000
    })
  })

  test('Should read no options as no headers and no read timeout', () => {
    expect(readLocationOptions([])).toEqual({
      headers: [],
      readTimeoutMs: undefined
    })
  })

  test.each([
    ['proxy_read_timeout 45', 45_000],
    ['proxy_read_timeout 250ms', 250],
    ['proxy_read_timeout 30s', 30_000],
    ['proxy_read_timeout 2m', 120_000],
    ['proxy_read_timeout 1h', 3_600_000],
    ['proxy_read_timeout 596h', 2_145_600_000],
    ['proxy_read_timeout 2147483647ms', 2_147_483_647]
  ])('Should read %j as %i milliseconds', (line, readTimeoutMs) => {
    expect(readLocationOptions([line]).readTimeoutMs).toBe(readTimeoutMs)
  })

  test.each([
    'proxy_read_timeout 0',
    'proxy_read_timeout 597h',
    'proxy_read_timeout 2147483648ms',
    'proxy_read_timeout 1m30s',
    'proxy_read_timeout 2d',
    'proxy_read_timeout -5s',
    'proxy_read_timeout',
    'proxy_read_timeout 5s 10s',
    'proxy_set_header Host',
    'proxy_set_header Host a b',
    'proxy_set_header "Bad Name" value',
    'proxy_set_header X-Colon: value',
    String.raw`proxy_set_header X-Split "one\ntwo"`,
    String.raw`proxy_set_header X-Return one\rtwo`,
    'proxy_set_header X-Nul "a\u0000b"'
  ])('Should refuse %j as a bad option, naming the line', (line) => {
    expect(refusalOf(() => readLocationOptions([line]))).toEqual({
      reason: 'bad option',
      details: { line }
    })
  })

  test.each([
    'proxy_set_header X-Request-Id $request_id',
    `proxy_set_header X-Host ${BRACED_HTTP_HOST}`,
    'proxy_set_header X-Both $scheme://$http_host',
    'proxy_set_header X-Price cost$5'
  ])('Should refuse %j as an unsupported variable, naming the line', (line) => {
    expect(refusalOf(() => readLocationOptions([line]))).toEqual({
      reason: 'unsupported variable',
      details: { line }
    })
  })

  test.each([
    ...sjpTestProxyLocations
      .flatMap(({ nginx_location_options: lines }) => lines)
      .filter((line) => !line.startsWith('proxy_set_header')),
    'proxy_pass https://elsewhere/',
    'add_header X-Extra yes'
  ])('Should refuse %j as an unsupported option, naming the line', (line) => {
    expect(refusalOf(() => readLocationOptions([line]))).toEqual({
      reason: 'unsupported option',
      details: { line }
    })
  })

  test('Should read the header names and values of each CDP tenant location whose options are all proxy_set_header or proxy_read_timeout', () => {
    const supportedLocations = sjpTestProxyLocations.filter(
      ({ nginx_location_options: lines }) =>
        lines.every(
          (line) =>
            line.startsWith('proxy_set_header ') ||
            line.startsWith('proxy_read_timeout ')
        )
    )

    expect(
      supportedLocations.map(
        ({ location_path: path, nginx_location_options: lines }) => ({
          path,
          headers: readLocationOptions(lines).headers
        })
      )
    ).toEqual([
      {
        path: '/manage-recycling-obligations',
        headers: [
          {
            name: 'host',
            value: {
              literal: 'waste-obligations-frontend.dev.cdp-int.defra.cloud'
            }
          },
          {
            name: 'x-forwarded-prefix',
            value: { literal: '/manage-recycling-obligations' }
          },
          { name: 'x-forwarded-for', value: { variable: 'remote_addr' } },
          { name: 'x-forwarded-proto', value: { variable: 'scheme' } },
          { name: 'x-forwarded-host', value: { variable: 'http_host' } }
        ]
      }
    ])
  })

  test.each([
    [
      ['proxy_set_header Host a.example', 'proxy_set_header host b.example'],
      'proxy_set_header host b.example'
    ],
    [
      ['proxy_read_timeout 5s', 'proxy_read_timeout 10s'],
      'proxy_read_timeout 10s'
    ]
  ])(
    'Should refuse %j as a duplicate option, naming the second line',
    (lines, line) => {
      expect(refusalOf(() => readLocationOptions(lines))).toEqual({
        reason: 'duplicate option',
        details: { line }
      })
    }
  )
})
