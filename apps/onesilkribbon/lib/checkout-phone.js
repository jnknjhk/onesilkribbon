const TRUNK_ZERO_CODES = new Set([
  '+44', '+61', '+64', '+49', '+33', '+31', '+46', '+32', '+43', '+353', '+41',
  '+358', '+30', '+36', '+40', '+359', '+421', '+386', '+385',
  '+81', '+82', '+886', '+60', '+66', '+63', '+62', '+84', '+91',
  '+971', '+966', '+972', '+90', '+27',
])

export const hasCheckoutTrunkZero = dialCode => TRUNK_ZERO_CODES.has(dialCode)

export function splitCheckoutPhone(value, defaultDialCode, dialCodes) {
  const clean = (value || '').trim().replace(/[\s().-]/g, '').replace(/^00/, '+')
  const dialCode = dialCodes.find(code => clean.startsWith(code))
  return dialCode ? { dialCode, phone: clean.slice(dialCode.length) }
    : { dialCode: defaultDialCode, phone: clean }
}

export function formatCheckoutPhone({ phone, dialCode }) {
  if (!phone) return null
  const clean = phone.replace(/[\s().-]/g, '').replace(/^00/, '+')
  if (clean.startsWith('+') || !dialCode) return clean
  return `${dialCode} ${TRUNK_ZERO_CODES.has(dialCode) ? clean.replace(/^0/, '') : clean}`
}
