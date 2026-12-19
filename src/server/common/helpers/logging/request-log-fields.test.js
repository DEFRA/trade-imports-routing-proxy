import { describe, expect, test } from 'vitest'

import {
  recordRequestLogFields,
  requestLogFieldsOf
} from './request-log-fields.js'

describe('#requestLogFields', () => {
  test('Should give back the fields recorded for a request logger', () => {
    const requestLogger = {}
    const fields = { url: { path: '/dashboard' } }

    recordRequestLogFields(requestLogger, fields)

    expect(requestLogFieldsOf(requestLogger)).toBe(fields)
  })

  test('Should give no fields for a logger nothing was recorded for', () => {
    expect(requestLogFieldsOf({})).toEqual({})
  })

  test('Should keep each request logger own fields apart', () => {
    const first = {}
    const second = {}

    recordRequestLogFields(first, { url: { path: '/first' } })
    recordRequestLogFields(second, { url: { path: '/second' } })

    expect(requestLogFieldsOf(first)).toEqual({ url: { path: '/first' } })
    expect(requestLogFieldsOf(second)).toEqual({ url: { path: '/second' } })
  })
})
