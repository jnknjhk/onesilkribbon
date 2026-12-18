// Single source of truth for the destinations the storefront can actually
// accept. Used by the checkout form (client), the server-side checkout
// validator, and the shipping policy page so the three cannot drift apart.
export const CHECKOUT_COUNTRIES = [
  { code:'GB', name:'United Kingdom',  dialCode:'+44',  continent:'Popular',      postcodeReg:/^[A-Z]{1,2}[0-9][0-9A-Z]?\s*[0-9][A-Z]{2}$/i, postcodeTip:'SW1A 2AA',   phoneReg:/^[0-9]{10,11}$/, noPostcode:false },
  { code:'US', name:'United States',   dialCode:'+1',   continent:'Popular',      postcodeReg:/^[0-9]{5}(-[0-9]{4})?$/,                       postcodeTip:'10001',      phoneReg:/^[0-9]{10}$/,    noPostcode:false, adminAreaLabel:'State',             adminAreaRequired:true, adminAreaReg:/^[\p{L}][\p{L}\p{M} .'-]{1,49}$/u, adminAreaTip:'CA'  },
  { code:'CA', name:'Canada',          dialCode:'+1',   continent:'Popular',      postcodeReg:/^[A-Z][0-9][A-Z]\s*[0-9][A-Z][0-9]$/i,         postcodeTip:'K1A 0B1',    phoneReg:/^[0-9]{10}$/,    noPostcode:false, adminAreaLabel:'Province',          adminAreaRequired:true, adminAreaReg:/^[\p{L}][\p{L}\p{M} .'-]{1,49}$/u, adminAreaTip:'ON'  },
  { code:'AU', name:'Australia',       dialCode:'+61',  continent:'Popular',      postcodeReg:/^[0-9]{4}$/,                                   postcodeTip:'2000',       phoneReg:/^[0-9]{9,10}$/,  noPostcode:false, adminAreaLabel:'State or Territory', adminAreaRequired:true, adminAreaReg:/^[\p{L}][\p{L}\p{M} .'-]{1,49}$/u, adminAreaTip:'NSW' },
  { code:'DE', name:'Germany',         dialCode:'+49',  continent:'Europe',       postcodeReg:/^[0-9]{5}$/,                                   postcodeTip:'10115',      phoneReg:/^[0-9]{10,11}$/, noPostcode:false },
  { code:'FR', name:'France',          dialCode:'+33',  continent:'Europe',       postcodeReg:/^[0-9]{5}$/,                                   postcodeTip:'75001',      phoneReg:/^[0-9]{9,10}$/,  noPostcode:false },
  { code:'NL', name:'Netherlands',     dialCode:'+31',  continent:'Europe',       postcodeReg:/^[0-9]{4}\s*[A-Z]{2}$/i,                       postcodeTip:'1011 AB',    phoneReg:/^[0-9]{9,10}$/,  noPostcode:false },
  { code:'IT', name:'Italy',           dialCode:'+39',  continent:'Europe',       postcodeReg:/^[0-9]{5}$/,                                   postcodeTip:'00118',      phoneReg:/^[0-9]{9,11}$/,  noPostcode:false },
  { code:'ES', name:'Spain',           dialCode:'+34',  continent:'Europe',       postcodeReg:/^[0-9]{5}$/,                                   postcodeTip:'28001',      phoneReg:/^[0-9]{9}$/,     noPostcode:false },
  { code:'SE', name:'Sweden',          dialCode:'+46',  continent:'Europe',       postcodeReg:/^[0-9]{3}\s*[0-9]{2}$/,                        postcodeTip:'111 22',     phoneReg:/^[0-9]{9,10}$/,  noPostcode:false },
  { code:'BE', name:'Belgium',         dialCode:'+32',  continent:'Europe',       postcodeReg:/^[0-9]{4}$/,                                   postcodeTip:'1000',       phoneReg:/^[0-9]{8,10}$/,  noPostcode:false },
  { code:'AT', name:'Austria',         dialCode:'+43',  continent:'Europe',       postcodeReg:/^[0-9]{4}$/,                                   postcodeTip:'1010',       phoneReg:/^[0-9]{7,13}$/,  noPostcode:false },
  { code:'DK', name:'Denmark',         dialCode:'+45',  continent:'Europe',       postcodeReg:/^[0-9]{4}$/,                                   postcodeTip:'1050',       phoneReg:/^[0-9]{8}$/,     noPostcode:false },
  { code:'IE', name:'Ireland',         dialCode:'+353', continent:'Europe',       postcodeReg:/^(?:[A-Z][0-9]{2}|D6W)\s*[A-Z0-9]{4}$/i,       postcodeTip:'D01 F5P2',   phoneReg:/^[0-9]{9,10}$/,  noPostcode:false },
  { code:'CH', name:'Switzerland',     dialCode:'+41',  continent:'Europe',       postcodeReg:/^[0-9]{4}$/,                                   postcodeTip:'8001',       phoneReg:/^[0-9]{9,10}$/,  noPostcode:false },
  { code:'CN', name:'China',           dialCode:'+86',  continent:'Asia Pacific', postcodeReg:/^[0-9]{6}$/,                                   postcodeTip:'100000',     phoneReg:/^1[3-9][0-9]{9}$/,noPostcode:false },
  { code:'HK', name:'Hong Kong',       dialCode:'+852', continent:'Asia Pacific', postcodeReg:/^.*$/,                                         postcodeTip:'(none)',     phoneReg:/^[0-9]{8}$/,     noPostcode:true  },
  { code:'JP', name:'Japan',           dialCode:'+81',  continent:'Asia Pacific', postcodeReg:/^[0-9]{3}-[0-9]{4}$/,                          postcodeTip:'100-0001',   phoneReg:/^0[0-9]{9,10}$/, noPostcode:false },
  { code:'SG', name:'Singapore',       dialCode:'+65',  continent:'Asia Pacific', postcodeReg:/^[0-9]{6}$/,                                   postcodeTip:'018956',     phoneReg:/^[0-9]{8}$/,     noPostcode:false },
  { code:'AE', name:'UAE',             dialCode:'+971', continent:'Middle East',  postcodeReg:/^.*$/,                                         postcodeTip:'(none)',     phoneReg:/^0[0-9]{8,9}$/,  noPostcode:true  },
]

export const CONTINENTS = ['Popular', 'Europe', 'Asia Pacific', 'Middle East']
export const checkoutCountry = code => CHECKOUT_COUNTRIES.find(country => country.code === code) || CHECKOUT_COUNTRIES[0]
export const isCheckoutCountry = code => CHECKOUT_COUNTRIES.some(country => country.code === code)
export const CHECKOUT_DIAL_CODES = [...new Map(
  CHECKOUT_COUNTRIES.map(country => [country.dialCode, country])
).entries()].map(([dialCode, country]) => {
  const shared = CHECKOUT_COUNTRIES.filter(c => c.dialCode === dialCode).map(c => c.name)
  return { ...country, dialLabel: `${dialCode} ${shared.join(' / ')}` }
})
export const checkoutDialCodes = CHECKOUT_DIAL_CODES.map(country => country.dialCode)

export function checkoutPostcodeError(code, value) {
  const country = checkoutCountry(code)
  const postcode = String(value ?? '').trim()
  if (country.noPostcode) return ''
  if (!postcode) return 'Required'
  return country.postcodeReg.test(postcode) ? '' : `Invalid postcode — e.g. ${country.postcodeTip}`
}

// US/CA/AU carriers and PayPal require the state/province/territory
// (PayPal admin_area_1). Other destinations keep accepting legacy checkouts
// without this field.
export function checkoutAdminAreaError(code, value) {
  const country = checkoutCountry(code)
  if (!country.adminAreaRequired) return ''
  const adminArea = String(value ?? '').trim()
  if (!adminArea) return 'Required'
  if (adminArea.length > 50 || !country.adminAreaReg.test(adminArea)) {
    return `Invalid ${country.adminAreaLabel.toLowerCase()} — e.g. ${country.adminAreaTip}`
  }
  return ''
}
