/**
 * The routing config was refused, so the proxy must not start.
 *
 * `reason` is a fixed phrase naming the check that failed. `details` holds
 * where it failed, any of `environment`, `file`, `locationPath`, `line`, `key`,
 * `service` and `variable`. `cause`, when set, is the error the check caught.
 */
export class RoutingConfigError extends Error {
  /**
   * @param {string} reason
   * @param {object} [details]
   * @param {{ cause?: unknown }} [options]
   */
  constructor(reason, details = {}, options = {}) {
    super(`Routing config refused: ${reason}`, options)
    this.name = 'RoutingConfigError'
    this.reason = reason
    this.details = details
  }

  /**
   * The same refusal, with the same cause, and more of where it failed.
   *
   * @param {object} details - added to the refusal's own details, which win
   */
  within(details) {
    return new RoutingConfigError(
      this.reason,
      { ...details, ...this.details },
      'cause' in this ? { cause: this.cause } : {}
    )
  }
}
