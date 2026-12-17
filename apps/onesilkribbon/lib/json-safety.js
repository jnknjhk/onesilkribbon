// Parse configuration stored as JSON in settings rows without letting corrupt
// data crash a server component. Logs identify the setting and failure type,
// never the stored contents (JSON.parse messages can echo snippets).
export function isPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function errorType(error) {
  if (error instanceof SyntaxError) return 'SyntaxError'
  return error?.name === 'TypeError' ? 'TypeError' : 'ParseError'
}

function logContext(context = {}) {
  const safe = {}
  if (typeof context.key === 'string') safe.key = context.key.slice(0, 120)
  if (typeof context.lang === 'string') safe.lang = context.lang.slice(0, 20)
  if (typeof context.label === 'string') safe.label = context.label.slice(0, 120)
  return safe
}

export function safeParseJsonObject(value, context = {}) {
  if (typeof value !== 'string') {
    console.error('Invalid JSON configuration', { ...logContext(context), error: 'TypeError', reason: 'expected-string' })
    return null
  }
  let parsed
  try {
    parsed = JSON.parse(value)
  } catch (error) {
    console.error('Invalid JSON configuration', { ...logContext(context), error: errorType(error), reason: 'parse' })
    return null
  }
  if (!isPlainObject(parsed)) {
    console.error('Invalid JSON configuration', { ...logContext(context), error: 'InvalidShape', reason: 'expected-object' })
    return null
  }
  return parsed
}

export function logInvalidConfiguration(context = {}, reason = 'invalid-shape') {
  console.error('Invalid JSON configuration', { ...logContext(context), error: 'InvalidShape', reason })
}
