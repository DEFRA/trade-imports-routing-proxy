import { tenantFields } from '#/server/common/helpers/logging/log-fields.js'

/**
 * A refused routing config: `reason` names the check that failed, `details`
 * says where, and `cause` is the error the check caught.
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

  /**
   * @returns {object} the log fields for this refusal: `reason` as
   *   `event.reason`, and `details` in `tenant.message`
   */
  logFields() {
    return { event: { reason: this.reason }, ...tenantFields(this.details) }
  }
}
