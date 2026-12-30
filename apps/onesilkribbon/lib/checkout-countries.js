// Single source of truth for the destinations the storefront can actually
// accept. Used by the checkout form (client), the server-side checkout
// validator, and the shipping policy page so the three cannot drift apart.
export const CHECKOUT_COUNTRIES = [
  // Popular
  { code:'GB', name:'United Kingdom',  dialCode:'+44',  continent:'Popular',      postcodeReg:/^[A-Z]{1,2}[0-9][0-9A-Z]?\s*[0-9][A-Z]{2}$/i, postcodeTip:'SW1A 2AA',   phoneReg:/^[0-9]{10,11}$/, noPostcode:false },
  { code:'US', name:'United States',   dialCode:'+1',   continent:'Popular',      postcodeReg:/^[0-9]{5}(-[0-9]{4})?$/,                       postcodeTip:'10001',      phoneReg:/^1?[0-9]{10}$/,   noPostcode:false, adminAreaLabel:'State',              adminAreaRequired:true, adminAreaReg:/^[\p{L}][\p{L}\p{M} .'-]{1,49}$/u, adminAreaTip:'CA'  },
  { code:'CA', name:'Canada',          dialCode:'+1',   continent:'Popular',      postcodeReg:/^[A-Z][0-9][A-Z]\s*[0-9][A-Z][0-9]$/i,         postcodeTip:'K1A 0B1',    phoneReg:/^1?[0-9]{10}$/,   noPostcode:false, adminAreaLabel:'Province',           adminAreaRequired:true, adminAreaReg:/^[\p{L}][\p{L}\p{M} .'-]{1,49}$/u, adminAreaTip:'ON'  },
  { code:'AU', name:'Australia',       dialCode:'+61',  continent:'Popular',      postcodeReg:/^[0-9]{4}$/,                                   postcodeTip:'2000',       phoneReg:/^[0-9]{9,10}$/,  noPostcode:false, adminAreaLabel:'State or Territory', adminAreaRequired:true, adminAreaReg:/^[\p{L}][\p{L}\p{M} .'-]{1,49}$/u, adminAreaTip:'NSW' },
  { code:'NZ', name:'New Zealand',     dialCode:'+64',  continent:'Popular',      postcodeReg:/^[0-9]{4}$/,                                   postcodeTip:'1010',       phoneReg:/^[0-9]{8,11}$/,  noPostcode:false },

  // Europe
  { code:'DE', name:'Germany',         dialCode:'+49',  continent:'Europe',       postcodeReg:/^[0-9]{5}$/,                                   postcodeTip:'10115',      phoneReg:/^[0-9]{10,12}$/, noPostcode:false },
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
  { code:'NO', name:'Norway',          dialCode:'+47',  continent:'Europe',       postcodeReg:/^[0-9]{4}$/,                                   postcodeTip:'0150',       phoneReg:/^[0-9]{8}$/,     noPostcode:false },
  { code:'FI', name:'Finland',         dialCode:'+358', continent:'Europe',       postcodeReg:/^[0-9]{5}$/,                                   postcodeTip:'00100',      phoneReg:/^[0-9]{7,11}$/,  noPostcode:false },
  { code:'PT', name:'Portugal',        dialCode:'+351', continent:'Europe',       postcodeReg:/^[0-9]{4}-?[0-9]{3}$/,                         postcodeTip:'1000-001',   phoneReg:/^[0-9]{9}$/,     noPostcode:false },
  { code:'PL', name:'Poland',          dialCode:'+48',  continent:'Europe',       postcodeReg:/^[0-9]{2}-?[0-9]{3}$/,                         postcodeTip:'00-001',     phoneReg:/^[0-9]{9}$/,     noPostcode:false },
  { code:'CZ', name:'Czechia',         dialCode:'+420', continent:'Europe',       postcodeReg:/^[0-9]{3}\s*[0-9]{2}$/,                        postcodeTip:'110 00',     phoneReg:/^[0-9]{9}$/,     noPostcode:false },
  { code:'GR', name:'Greece',          dialCode:'+30',  continent:'Europe',       postcodeReg:/^[0-9]{3}\s*[0-9]{2}$/,                        postcodeTip:'105 57',     phoneReg:/^[0-9]{10}$/,    noPostcode:false },
  { code:'HU', name:'Hungary',         dialCode:'+36',  continent:'Europe',       postcodeReg:/^[0-9]{4}$/,                                   postcodeTip:'1011',       phoneReg:/^[0-9]{8,10}$/,  noPostcode:false },
  { code:'RO', name:'Romania',         dialCode:'+40',  continent:'Europe',       postcodeReg:/^[0-9]{6}$/,                                   postcodeTip:'010011',     phoneReg:/^[0-9]{9,10}$/,  noPostcode:false },
  { code:'BG', name:'Bulgaria',        dialCode:'+359', continent:'Europe',       postcodeReg:/^[0-9]{4}$/,                                   postcodeTip:'1000',       phoneReg:/^[0-9]{8,10}$/,  noPostcode:false },
  { code:'LU', name:'Luxembourg',      dialCode:'+352', continent:'Europe',       postcodeReg:/^(?:L-?)?[0-9]{4}$/i,                          postcodeTip:'1111',       phoneReg:/^[0-9]{6,11}$/,  noPostcode:false },
  { code:'IS', name:'Iceland',         dialCode:'+354', continent:'Europe',       postcodeReg:/^[0-9]{3}$/,                                   postcodeTip:'101',        phoneReg:/^[0-9]{7}$/,     noPostcode:false },
  { code:'SK', name:'Slovakia',        dialCode:'+421', continent:'Europe',       postcodeReg:/^[0-9]{3}\s*[0-9]{2}$/,                        postcodeTip:'811 01',     phoneReg:/^[0-9]{9,10}$/,  noPostcode:false },
  { code:'SI', name:'Slovenia',        dialCode:'+386', continent:'Europe',       postcodeReg:/^[0-9]{4}$/,                                   postcodeTip:'1000',       phoneReg:/^[0-9]{8,9}$/,   noPostcode:false },
  { code:'HR', name:'Croatia',         dialCode:'+385', continent:'Europe',       postcodeReg:/^[0-9]{5}$/,                                   postcodeTip:'10000',      phoneReg:/^[0-9]{8,10}$/,  noPostcode:false },
  { code:'EE', name:'Estonia',         dialCode:'+372', continent:'Europe',       postcodeReg:/^[0-9]{5}$/,                                   postcodeTip:'10111',      phoneReg:/^[0-9]{7,8}$/,   noPostcode:false },
  { code:'LV', name:'Latvia',          dialCode:'+371', continent:'Europe',       postcodeReg:/^(?:LV-?)?[0-9]{4}$/i,                         postcodeTip:'LV-1010',    phoneReg:/^[0-9]{8}$/,     noPostcode:false },
  { code:'LT', name:'Lithuania',       dialCode:'+370', continent:'Europe',       postcodeReg:/^(?:LT-?)?[0-9]{5}$/i,                         postcodeTip:'LT-01100',   phoneReg:/^[0-9]{8,9}$/,   noPostcode:false },
  { code:'CY', name:'Cyprus',          dialCode:'+357', continent:'Europe',       postcodeReg:/^[0-9]{4}$/,                                   postcodeTip:'1010',       phoneReg:/^[0-9]{8}$/,     noPostcode:false },
  { code:'MT', name:'Malta',           dialCode:'+356', continent:'Europe',       postcodeReg:/^[A-Z]{3}\s*[0-9]{4}$/i,                       postcodeTip:'VLT 1117',   phoneReg:/^[0-9]{8}$/,     noPostcode:false },

  // Asia Pacific
  { code:'CN', name:'China',           dialCode:'+86',  continent:'Asia Pacific', postcodeReg:/^[0-9]{6}$/,                                   postcodeTip:'100000',     phoneReg:/^1[3-9][0-9]{9}$/,noPostcode:false },
  { code:'HK', name:'Hong Kong',       dialCode:'+852', continent:'Asia Pacific', postcodeReg:/^.*$/,                                         postcodeTip:'(none)',     phoneReg:/^[0-9]{8}$/,     noPostcode:true  },
  { code:'MO', name:'Macau',           dialCode:'+853', continent:'Asia Pacific', postcodeReg:/^.*$/,                                         postcodeTip:'(none)',     phoneReg:/^[0-9]{8}$/,     noPostcode:true  },
  { code:'TW', name:'Taiwan',          dialCode:'+886', continent:'Asia Pacific', postcodeReg:/^[0-9]{3,6}$/,                                 postcodeTip:'100',        phoneReg:/^[0-9]{8,10}$/,  noPostcode:false },
  { code:'JP', name:'Japan',           dialCode:'+81',  continent:'Asia Pacific', postcodeReg:/^[0-9]{3}-?[0-9]{4}$/,                         postcodeTip:'100-0001',   phoneReg:/^0[0-9]{9,10}$/, noPostcode:false },
  { code:'KR', name:'South Korea',     dialCode:'+82',  continent:'Asia Pacific', postcodeReg:/^[0-9]{5}$/,                                   postcodeTip:'04524',      phoneReg:/^[0-9]{9,11}$/,  noPostcode:false },
  { code:'SG', name:'Singapore',       dialCode:'+65',  continent:'Asia Pacific', postcodeReg:/^[0-9]{6}$/,                                   postcodeTip:'018956',     phoneReg:/^[0-9]{8}$/,     noPostcode:false },
  { code:'MY', name:'Malaysia',        dialCode:'+60',  continent:'Asia Pacific', postcodeReg:/^[0-9]{5}$/,                                   postcodeTip:'50000',      phoneReg:/^[0-9]{9,11}$/,  noPostcode:false },
  { code:'TH', name:'Thailand',        dialCode:'+66',  continent:'Asia Pacific', postcodeReg:/^[0-9]{5}$/,                                   postcodeTip:'10110',      phoneReg:/^[0-9]{9,10}$/,  noPostcode:false },
  { code:'PH', name:'Philippines',     dialCode:'+63',  continent:'Asia Pacific', postcodeReg:/^[0-9]{4}$/,                                   postcodeTip:'1000',       phoneReg:/^[0-9]{10,11}$/, noPostcode:false },
  { code:'ID', name:'Indonesia',       dialCode:'+62',  continent:'Asia Pacific', postcodeReg:/^[0-9]{5}$/,                                   postcodeTip:'10110',      phoneReg:/^[0-9]{9,13}$/,  noPostcode:false },
  { code:'VN', name:'Vietnam',         dialCode:'+84',  continent:'Asia Pacific', postcodeReg:/^[0-9]{5,6}$/,                                 postcodeTip:'100000',     phoneReg:/^[0-9]{9,11}$/,  noPostcode:false },
  { code:'IN', name:'India',           dialCode:'+91',  continent:'Asia Pacific', postcodeReg:/^[0-9]{6}$/,                                   postcodeTip:'110001',     phoneReg:/^[0-9]{10,11}$/, noPostcode:false },

  // Americas
  { code:'MX', name:'Mexico',          dialCode:'+52',  continent:'Americas',     postcodeReg:/^[0-9]{5}$/,                                   postcodeTip:'06600',      phoneReg:/^[0-9]{10}$/,    noPostcode:false },
  { code:'BR', name:'Brazil',          dialCode:'+55',  continent:'Americas',     postcodeReg:/^[0-9]{5}-?[0-9]{3}$/,                         postcodeTip:'01001-000',  phoneReg:/^[0-9]{10,11}$/, noPostcode:false },
  { code:'CL', name:'Chile',           dialCode:'+56',  continent:'Americas',     postcodeReg:/^[0-9]{7}$/,                                   postcodeTip:'8320000',    phoneReg:/^[0-9]{9}$/,     noPostcode:false },
  { code:'CO', name:'Colombia',        dialCode:'+57',  continent:'Americas',     postcodeReg:/^[0-9]{6}$/,                                   postcodeTip:'110111',     phoneReg:/^[0-9]{10}$/,    noPostcode:false },
  { code:'AR', name:'Argentina',       dialCode:'+54',  continent:'Americas',     postcodeReg:/^[A-Z]?[0-9]{4}[A-Z]{0,3}$/i,                  postcodeTip:'C1002',      phoneReg:/^[0-9]{10,11}$/, noPostcode:false },

  // Middle East
  { code:'AE', name:'UAE',             dialCode:'+971', continent:'Middle East',  postcodeReg:/^.*$/,                                         postcodeTip:'(none)',     phoneReg:/^0[0-9]{8,9}$/,  noPostcode:true  },
  { code:'SA', name:'Saudi Arabia',    dialCode:'+966', continent:'Middle East',  postcodeReg:/^[0-9]{5}(-[0-9]{4})?$/,                       postcodeTip:'11564',      phoneReg:/^[0-9]{9,10}$/,  noPostcode:false },
  { code:'QA', name:'Qatar',           dialCode:'+974', continent:'Middle East',  postcodeReg:/^.*$/,                                         postcodeTip:'(none)',     phoneReg:/^[0-9]{8}$/,     noPostcode:true  },
  { code:'KW', name:'Kuwait',          dialCode:'+965', continent:'Middle East',  postcodeReg:/^[0-9]{5}$/,                                   postcodeTip:'13001',      phoneReg:/^[0-9]{8}$/,     noPostcode:false },
  { code:'IL', name:'Israel',          dialCode:'+972', continent:'Middle East',  postcodeReg:/^[0-9]{5,7}$/,                                 postcodeTip:'6100001',    phoneReg:/^[0-9]{9,10}$/,  noPostcode:false },
  { code:'TR', name:'Turkey',          dialCode:'+90',  continent:'Middle East',  postcodeReg:/^[0-9]{5}$/,                                   postcodeTip:'34000',      phoneReg:/^[0-9]{10,11}$/, noPostcode:false },

  // Africa
  { code:'ZA', name:'South Africa',    dialCode:'+27',  continent:'Africa',       postcodeReg:/^[0-9]{4}$/,                                   postcodeTip:'2000',       phoneReg:/^[0-9]{9,10}$/,  noPostcode:false },
]

export const CONTINENTS = ['Popular', 'Europe', 'Asia Pacific', 'Americas', 'Middle East', 'Africa']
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
