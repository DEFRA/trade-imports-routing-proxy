const refusalFrom = (error) => ({
  reason: error.reason,
  details: error.details
})

/**
 * Runs `read` and reports how it refused, so a test can compare the whole
 * refusal in one assertion.
 *
 * @param {() => unknown} read - a check that throws, or rejects, with an error
 *   carrying `reason` and `details`
 * @returns {{ reason: string, details: object } | 'not refused' | Promise<{ reason: string, details: object } | 'not refused'>}
 *   the error's reason and details, or `'not refused'`; a promise of either
 *   when `read` returns a promise
 */
export const refusalOf = (read) => {
  try {
    const result = read()
    return result instanceof Promise
      ? result.then(() => 'not refused', refusalFrom)
      : 'not refused'
  } catch (error) {
    return refusalFrom(error)
  }
}
