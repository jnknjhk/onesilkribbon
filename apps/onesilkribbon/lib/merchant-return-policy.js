export const STANDARD_RETURN_DAYS = 14
const RETURNS_POLICY_URL = 'https://onesilkribbon.com/shipping-returns'

export function productReturnPolicy(product = null) {
  // Cut-to-order silk fabric is custom-cut per order and non-returnable for
  // change of mind (faulty or incorrect items are always refunded or replaced).
  if (product?.collection === 'silk-fabric') {
    return {
      '@type': 'MerchantReturnPolicy',
      applicableCountry: 'GB',
      returnPolicyCategory: 'https://schema.org/MerchantReturnNotPermitted',
      merchantReturnLink: RETURNS_POLICY_URL,
    }
  }
  // Standard fixed catalogue options (ribbons, studio tools, adornments) use
  // the 14-day return window.
  return {
    '@type': 'MerchantReturnPolicy',
    applicableCountry: 'GB',
    returnPolicyCategory: 'https://schema.org/MerchantReturnFiniteReturnWindow',
    merchantReturnDays: STANDARD_RETURN_DAYS,
    returnMethod: 'https://schema.org/ReturnByMail',
    returnFees: 'https://schema.org/ReturnFeesCustomerResponsibility',
    merchantReturnLink: RETURNS_POLICY_URL,
  }
}
