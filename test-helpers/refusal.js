const refusalFrom = (error) => ({
  reason: error.reason,
  details: error.details
})

/**
 * Runs `refusingCall` and reports how it refused, so a test can compare the
 * whole refusal in one assertion.
 *
 * @param {() => unknown} refusingCall - a call that throws, or rejects, with
 *   an error carrying `reason` and `details`
 * @returns {{ reason: string, details: object } | 'not refused' | Promise<{ reason: string, details: object } | 'not refused'>}
 *   the error's reason and details, or `'not refused'`; a promise of either
 *   when `refusingCall` returns a promise
 */
export const refusalOf = (refusingCall) => {
  try {
    const result = refusingCall()
    return result instanceof Promise
      ? result.then(() => 'not refused', refusalFrom)
      : 'not refused'
  } catch (error) {
    return refusalFrom(error)
  }
}
