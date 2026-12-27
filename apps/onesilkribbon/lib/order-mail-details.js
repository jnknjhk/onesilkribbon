export function orderMailDetails(order, { discount, freeShipping }) {
  const [firstName, ...lastNames] = (order.shipping_name || '').split(' ')
  return {
    form: {
      email: order.customer_email, firstName, lastName: lastNames.join(' '),
      line1: order.shipping_line1, line2: order.shipping_line2 || '', city: order.shipping_city,
      postcode: order.shipping_postcode, country: order.shipping_country, phone: order.phone || '',
    },
    totals: {
      subtotal: order.subtotal_gbp, shipping: order.shipping_gbp, total: order.total_gbp,
      settlementCurrency: order.settlement_currency || 'GBP',
      settlementSubtotal: order.settlement_subtotal ?? null,
      settlementShipping: order.settlement_shipping ?? null,
      settlementDiscount: order.settlement_discount ?? null,
      settlementTotal: order.settlement_total ?? null,
      fxRate: order.fx_rate_snapshot ?? null,
      discount, freeShipping,
    },
  }
}
