import { NextResponse } from 'next/server'
import { verifyCancelProof } from '@/lib/payment-proof'

const SITE = (process.env.NEXT_PUBLIC_SITE_URL || 'https://onesilkribbon.com').replace(/\/$/, '')

export function checkoutCancelOrder(request) {
  const { searchParams } = new URL(request.url)
  const order = searchParams.get('order')
  const proof = searchParams.get('proof')
  return order && order.length <= 100 && verifyCancelProof(proof, order) ? order : null
}

export function checkoutCancelRedirect(code) {
  const response = NextResponse.redirect(`${SITE}/checkout?payment_error=${code}`)
  response.headers.set('Referrer-Policy', 'no-referrer')
  response.headers.set('Cache-Control', 'no-store')
  return response
}
