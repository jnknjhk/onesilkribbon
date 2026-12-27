// Dynamic estimated delivery date window matching /shipping-returns 6-stage
// business-day timeline: 2 business days dispatch + 7–15 business days transit
// = 9–17 business days from today (skipping Saturday & Sunday).

export const DISPATCH_BUSINESS_DAYS = 2
export const TRANSIT_MIN_BUSINESS_DAYS = 7
export const TRANSIT_MAX_BUSINESS_DAYS = 15

export function addBusinessDays(startDate, businessDays) {
  const date = new Date(Date.UTC(
    startDate.getUTCFullYear(),
    startDate.getUTCMonth(),
    startDate.getUTCDate(),
  ))
  let remaining = Math.max(0, Math.floor(Number(businessDays) || 0))
  while (remaining > 0) {
    date.setUTCDate(date.getUTCDate() + 1)
    const day = date.getUTCDay()
    if (day !== 0 && day !== 6) remaining -= 1
  }
  return date
}

export function estimatedDeliveryRange(now = new Date(), locale = 'en-GB') {
  const base = now instanceof Date && !Number.isNaN(now.getTime()) ? now : new Date()
  const earliest = addBusinessDays(base, DISPATCH_BUSINESS_DAYS + TRANSIT_MIN_BUSINESS_DAYS)
  const latest = addBusinessDays(base, DISPATCH_BUSINESS_DAYS + TRANSIT_MAX_BUSINESS_DAYS)
  try {
    const fmt = new Intl.DateTimeFormat(locale || 'en-GB', {
      month: 'short',
      day: 'numeric',
      timeZone: 'UTC',
    })
    return `${fmt.format(earliest)} – ${fmt.format(latest)}`
  } catch {
    const fmt = new Intl.DateTimeFormat('en-GB', {
      month: 'short',
      day: 'numeric',
      timeZone: 'UTC',
    })
    return `${fmt.format(earliest)} – ${fmt.format(latest)}`
  }
}
