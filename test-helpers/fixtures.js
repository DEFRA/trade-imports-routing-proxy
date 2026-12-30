import { readFileSync } from 'node:fs'

/**
 * @param {string} fixturePath - the file's path under `test-helpers/fixtures/`
 * @returns {string} the fixture's text
 */
export const fixtureText = (fixturePath) =>
  readFileSync(new URL(`./fixtures/${fixturePath}`, import.meta.url), 'utf8')

/**
 * @param {string} fixturePath - the file's path under `test-helpers/fixtures/`
 * @returns {unknown} the fixture's JSON, parsed
 */
export const fixtureJson = (fixturePath) => JSON.parse(fixtureText(fixturePath))
