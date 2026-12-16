import { NextResponse } from 'next/server'
import { publicOrigin } from './public-origin'
import { verifyCancelProof } from '@/lib/payment-proof'

const SITE = (process.env.NEXT_PUBLIC_SITE_URL || 'https://onesilkribbon.com').replace(/\/+$/, '')

function cancelOrigin(request) {
  if (!request) return SITE
  // 复用 publicOrigin（www 别名与尾斜杠处理），避免取消后跳到另一个源丢掉购物车。
  if (typeof publicOrigin === 'function') return publicOrigin(request).replace(/\/+$/, '')
  const configured = process.env.NEXT_PUBLIC_SITE_URL
  if (!configured && process.env.NODE_ENV === 'development') {
    try { return new URL(request.url).origin } catch {}
  }
  try {
    const origin = new URL(configured || 'https://onesilkribbon.com').origin
    if (origin === 'https://onesilkribbon.com' && request.headers?.get?.('host')?.toLowerCase() === 'www.onesilkribbon.com') {
      return 'https://www.onesilkribbon.com'
    }
    return origin
  } catch {
    return SITE
  }
}

export function checkoutCancelOrder(request) {
  const { searchParams } = new URL(request.url)
  const order = searchParams.get('order')
  const proof = searchParams.get('proof')
  return order && order.length <= 100 && verifyCancelProof(proof, order) ? order : null
}

export function checkoutCancelRedirect(code, request) {
  const response = NextResponse.redirect(`${cancelOrigin(request)}/checkout?payment_error=${code}`)
  response.headers.set('Referrer-Policy', 'no-referrer')
  response.headers.set('Cache-Control', 'no-store')
  return response
}
