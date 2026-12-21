import { describe, expect, test } from 'vitest'

import { createLogger } from './logger.js'
import { ecsLine, recordCdpCheckedLines } from '#/test-helpers/ecs-log-lines.js'

describe('createLogger', () => {
  const ecsLog = recordCdpCheckedLines()

  test('Should write a fatal line from a child logger in ECS, with the child bindings', () => {
    createLogger()
      .child({ server: { address: 'redis:6379' } })
      .fatal('Redis unreachable')

    expect(ecsLog.lines()).toEqual([
      ecsLine({
        level: 'fatal',
        message: 'Redis unreachable',
        fields: { server: { address: 'redis:6379' } }
      })
    ])
  })

  test('Should write a line logged with hapi tags without the tags field', () => {
    createLogger().info({ tags: ['cache'] }, 'Cache up')

    expect(ecsLog.lines()).toEqual([
      ecsLine({ level: 'info', message: 'Cache up' })
    ])
  })

  test('Should write an err as the ECS error with its type, message, own code and stack trace', () => {
    const err = Object.assign(new Error('token stale'), {
      code: 'STALE_CONCURRENCY_TOKEN'
    })

    createLogger().warn({ err }, 'Save refused')

    expect(ecsLog.lines()[0].error).toEqual({
      type: 'Error',
      message: 'token stale',
      code: 'STALE_CONCURRENCY_TOKEN',
      stack_trace: expect.stringMatching(/^Error: token stale\n/)
    })
  })

  test('Should write a numeric err code as the ECS error code string', () => {
    const err = Object.assign(new Error('upstream refused'), { code: 503 })

    createLogger().warn({ err }, 'Save refused')

    expect(ecsLog.lines()[0].error.code).toBe('503')
  })

  test.each([[null], ['']])(
    'Should write an err whose code is %o as the ECS error with no code',
    (code) => {
      const err = Object.assign(new Error('upstream refused'), { code })

      createLogger().warn({ err }, 'Save refused')

      expect(ecsLog.lines()[0].error).toEqual({
        type: 'Error',
        message: 'upstream refused',
        stack_trace: expect.stringMatching(/^Error: upstream refused\n/)
      })
    }
  )

  const errorWithCause = () =>
    new Error('Save refused', {
      cause: Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' })
    })

  test('Should write the code of the error an err was caused by as the ECS error code', () => {
    createLogger().warn({ err: errorWithCause() }, 'Save refused')

    expect(ecsLog.lines()[0].error.code).toBe('ECONNRESET')
  })

  test('Should write the error an err was caused by into the ECS stack trace', () => {
    createLogger().warn({ err: errorWithCause() }, 'Save refused')

    expect(ecsLog.lines()[0].error.stack_trace).toContain(
      'caused by: Error: socket hang up'
    )
  })

  test.each([
    ['text', 'access_denied', 'access_denied'],
    ['an object', { reason: 'denied' }, '{"reason":"denied"}']
  ])(
    'Should write an err that is %s, not an Error, as the ECS error message',
    (_kind, err, message) => {
      createLogger().error({ err }, 'Sign-in failed')

      expect(ecsLog.lines()).toEqual([
        ecsLine({
          level: 'error',
          message: 'Sign-in failed',
          fields: { error: { message } }
        })
      ])
    }
  )

  test('Should write a field named error that is not an err as it was given', () => {
    createLogger().warn({ error: { code: 'QUOTA' } }, 'Refused')

    expect(ecsLog.lines()[0].error).toEqual({ code: 'QUOTA' })
  })
})
