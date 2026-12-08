export const checkoutInProgress = () => Response.json({
  code: 'checkout_in_progress',
  error: 'This checkout is still being processed. Wait a moment and retry the same payment method.',
}, { status: 409 })

export const checkoutAlreadyCompleted = () => Response.json({
  code: 'checkout_already_completed',
  error: 'This checkout is already complete. Check your order confirmation before paying again.',
}, { status: 409 })

export const checkoutRestarted = () => Response.json({
  code: 'checkout_restarted',
  error: 'This checkout was restarted in another tab or request. Refresh the page and try again.',
}, { status: 409 })

export const invalidCheckoutDetails = () => Response.json({
  error: 'Please check your contact and delivery details.',
}, { status: 400 })

export const checkoutStockChanged = () => Response.json({
  error: 'Stock or promo availability changed. Please review your basket and try again.',
}, { status: 409 })
