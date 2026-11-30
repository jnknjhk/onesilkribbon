export function parseStockQuantity(value, { allowNegative = false, allowFraction = false } = {}) {
  if (typeof value !== 'number' && (typeof value !== 'string' || !/^-?\d+(?:\.\d+)?$/.test(value.trim()))) return null
  const quantity = Number(value)
  const exact = allowFraction ? Number.isSafeInteger(quantity * 10) : Number.isInteger(quantity)
  return exact && quantity >= (allowNegative ? -2147483648 : 0) && quantity <= 2147483647 ? quantity : null
}
