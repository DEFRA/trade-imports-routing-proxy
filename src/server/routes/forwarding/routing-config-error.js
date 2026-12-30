/**
 * The routing config was refused, so the proxy must not start.
 *
 * `reason` is a fixed phrase naming the check that failed. `details` holds
 * where it failed, any of `environment`, `file`, `locationPath`, `line`, `key`,
 * `service` and `variable`.
 */
export class RoutingConfigError extends Error {
  constructor(reason, details = {}) {
    super(`Routing config refused: ${reason}`)
    this.name = 'RoutingConfigError'
    this.reason = reason
    this.details = details
  }

  /**
   * The same refusal with more of where it failed.
   *
   * @param {object} details - added to the refusal's own details, which win
   */
  within(details) {
    return new RoutingConfigError(this.reason, { ...details, ...this.details })
  }
}
