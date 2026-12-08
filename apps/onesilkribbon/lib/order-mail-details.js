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
      discount, freeShipping,
    },
  }
}
