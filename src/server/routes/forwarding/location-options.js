import { RoutingConfigError } from './routing-config-error.js'

const SUPPORTED_VARIABLES = new Set(['remote_addr', 'scheme', 'http_host'])
const HTTP_HEADER_NAME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/
const HTTP_HEADER_VALUE = /^[\t\x20-\x7e\x80-\xff]*$/
const TIME_WITH_UNIT = /^([1-9]\d*)(ms|s|m|h)?$/
const MILLISECONDS_PER_UNIT = { ms: 1, s: 1000, m: 60_000, h: 3_600_000 }
const UNESCAPED = { '"': '"', "'": "'", '\\': '\\', t: '\t', r: '\r', n: '\n' }

const isBlank = (character) => /[ \t\r\n]/.test(character)

const refuseLine = (reason, line) => {
  throw new RoutingConfigError(reason, { line })
}

const escapedCharacter = (line, index) => {
  const next = line[index + 1]
  if (next === undefined) {
    refuseLine('bad option', line)
  }
  return UNESCAPED[next] ?? `\\${next}`
}

const readQuotedArgument = (line, openingIndex) => {
  const quote = line[openingIndex]
  let text = ''
  let index = openingIndex + 1
  while (index < line.length && line[index] !== quote) {
    if (line[index] === '\\') {
      text += escapedCharacter(line, index)
      index += 2
    } else {
      text += line[index]
      index += 1
    }
  }
  const followedByBlankOrEnd =
    line[index + 1] === undefined || isBlank(line[index + 1])
  if (index >= line.length || !followedByBlankOrEnd) {
    refuseLine('bad option', line)
  }
  return { text, nextIndex: index + 1 }
}

const bracedVariableEnd = (line, openingIndex) => {
  const closingIndex = line.indexOf('}', openingIndex)
  if (closingIndex === -1) {
    refuseLine('bad option', line)
  }
  return closingIndex + 1
}

const readBareArgument = (line, startIndex) => {
  let text = ''
  let index = startIndex
  while (index < line.length && !isBlank(line[index])) {
    const character = line[index]
    if (character === '{' && line[index - 1] === '$') {
      const endIndex = bracedVariableEnd(line, index)
      text += line.slice(index, endIndex)
      index = endIndex
      continue
    }
    if (character === ';' || character === '{' || character === '}') {
      refuseLine('bad option', line)
    }
    if (character === '\\') {
      text += escapedCharacter(line, index)
      index += 2
    } else {
      text += character
      index += 1
    }
  }
  return { text, nextIndex: index }
}

/**
 * Splits one nginx directive line into its arguments as nginx reads them:
 * runs of spaces or tabs separate arguments, a `"..."` or `'...'` argument is
 * one argument without its quotes, `\"`, `\'` and `\\` stand for the
 * character escaped, `\t`, `\r` and `\n` for a tab, carriage return and line
 * feed, and any other `\` is kept with the character after it.
 *
 * @param {string} line - a directive, without its closing `;`
 * @returns {string[]} the directive name followed by its arguments
 * @throws {RoutingConfigError} when the line holds `;`, `{` or `}` outside
 *   quotes, starts a comment, leaves a quote open, or holds no directive
 */
export const directiveArguments = (line) => {
  const words = []
  let index = 0
  while (index < line.length) {
    const character = line[index]
    if (isBlank(character)) {
      index += 1
      continue
    }
    if (character === '#') {
      refuseLine('bad option', line)
    }
    const { text, nextIndex } =
      character === '"' || character === "'"
        ? readQuotedArgument(line, index)
        : readBareArgument(line, index)
    words.push(text)
    index = nextIndex
  }
  if (words.length === 0) {
    refuseLine('bad option', line)
  }
  return words
}

const headerValueOf = (value, line) => {
  if (!HTTP_HEADER_VALUE.test(value)) {
    refuseLine('bad option', line)
  }
  if (!value.includes('$')) {
    return { literal: value }
  }
  const variable = value.slice(1)
  if (!value.startsWith('$') || !SUPPORTED_VARIABLES.has(variable)) {
    refuseLine('unsupported variable', line)
  }
  return { variable }
}

const headerDirectiveOf = (args, line) => {
  const [name, value] = args
  if (args.length !== 2 || !HTTP_HEADER_NAME.test(name)) {
    refuseLine('bad option', line)
  }
  return { name: name.toLowerCase(), value: headerValueOf(value, line) }
}

const readTimeoutMsOf = (args, line) => {
  const match = args.length === 1 && TIME_WITH_UNIT.exec(args[0])
  if (!match) {
    refuseLine('bad option', line)
  }
  const [, amount, unit = 's'] = match
  return Number(amount) * MILLISECONDS_PER_UNIT[unit]
}

const addHeaderDirective = (options, directive, line) => {
  if (options.headers.some(({ name }) => name === directive.name)) {
    refuseLine('duplicate option', line)
  }
  options.headers.push(directive)
}

const addReadTimeout = (options, readTimeoutMs, line) => {
  if (options.readTimeoutMs !== undefined) {
    refuseLine('duplicate option', line)
  }
  options.readTimeoutMs = readTimeoutMs
}

/**
 * Reads a location's `nginx_location_options`, allowing only
 * `proxy_set_header <name> <value>` and `proxy_read_timeout <time>`.
 *
 * @param {string[]} lines - the option lines, as in the tenant file
 * @returns {{
 *   headers: Array<{ name: string, value: { literal: string } | { variable: string } }>,
 *   readTimeoutMs: number | undefined
 * }} each header to set, its name in lower case and its value literal text
 *   (empty for a header not sent) or one of `remote_addr`, `scheme` and
 *   `http_host`; and the read timeout in milliseconds, when set
 * @throws {RoutingConfigError} naming the line, for any other directive, a
 *   malformed one, a header value no HTTP request may carry, an unsupported
 *   variable, or a header or timeout set twice
 */
export const readLocationOptions = (lines) => {
  const options = { headers: [], readTimeoutMs: undefined }
  for (const line of lines) {
    const [directive, ...args] = directiveArguments(line)
    if (directive === 'proxy_set_header') {
      addHeaderDirective(options, headerDirectiveOf(args, line), line)
    } else if (directive === 'proxy_read_timeout') {
      addReadTimeout(options, readTimeoutMsOf(args, line), line)
    } else {
      refuseLine('unsupported option', line)
    }
  }
  return options
}
