// A tracking checkpoint belongs to a parcel, not just to an order. The store
// saves carrier labels ("Royal Mail"), AfterShip returns slugs ("royal-mail"),
// and historical rows may use either. Known aliases are the same carrier.
const carrierSlug = value => String(value || '').toLowerCase().replace(/[^a-z0-9]/g, '')

const CARRIER_ALIASES = new Map([
  ['royalmail', 'royalmail'], ['royalmailgroup', 'royalmail'],
  ['dhl', 'dhl'], ['dhlexpress', 'dhl'], ['dhlecommerce', 'dhl'], ['dhlglobalmail', 'dhl'],
  ['evri', 'evri'], ['hermes', 'evri'],
  ['dpd', 'dpd'], ['dpdgroup', 'dpd'], ['dpduk', 'dpd'],
  ['parcelforce', 'parcelforce'], ['parcelforceworldwide', 'parcelforce'],
  ['ups', 'ups'], ['fedex', 'fedex'],
  ['chinapost', 'chinapost'], ['yunexpress', 'yunexpress'],
  ['4px', '4px'], ['yanwen', 'yanwen'],
])

export const carrierKey = value => {
  const slug = carrierSlug(value)
  return CARRIER_ALIASES.get(slug) || slug
}

const eventTrackingNumber = event => String(event.trackingNumber ?? event.tracking_number ?? '').trim()

// Manual, order-level events have no tracking number and apply to every parcel.
// A row without a carrier cannot prove which parcel it belongs to, so it never
// matches the current shipment even when the tracking number is the same.
function isCurrentParcel(event, trackingNumber, carrier) {
  const tracking = String(trackingNumber || '').trim()
  const eventNumber = eventTrackingNumber(event)
  if (!eventNumber) return true
  if (!tracking || eventNumber !== tracking) return false
  const expectedCarrier = carrierKey(carrier)
  const eventCarrier = carrierKey(event.carrier)
  return Boolean(expectedCarrier) && eventCarrier === expectedCarrier
}

export function currentShipment(events, trackingNumber, carrier) {
  return (events || []).filter(event => isCurrentParcel(event, trackingNumber, carrier))
}
