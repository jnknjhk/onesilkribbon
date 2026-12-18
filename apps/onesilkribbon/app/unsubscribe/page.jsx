import Link from 'next/link'
import { supabaseAdmin } from '@osr/core/lib/supabase'
import { isValidUnsubscribeToken, resolveUnsubscribeEmail } from '@/lib/unsubscribe'

export const dynamic = 'force-dynamic'

export const metadata = {
  title: 'Unsubscribe',
  description: 'Manage your One Silk Ribbon email preferences.',
  robots: { index: false, follow: false },
  // The unsubscribe token lives in this page's query string; never send it as
  // a referrer to other pages or third parties.
  referrer: 'no-referrer',
}

export default async function UnsubscribePage({ searchParams }) {
  const params = await searchParams
  const token = typeof params?.token === 'string' ? params.token : ''
  const legacyEmail = typeof params?.email === 'string' ? params.email : ''
  const done = params?.done === '1'
  const errorParam = typeof params?.error === 'string' ? params.error : ''
  const error = errorParam === '1' || errorParam === 'unavailable'

  let email = ''
  let lookupFailed = false
  let alreadyUnsubscribed = false
  if (!done && !error && token) {
    try {
      email = await resolveUnsubscribeEmail(token, legacyEmail)
      if (email) {
        try {
          const { data } = await supabaseAdmin
            .from('subscribers')
            .select('status')
            .eq('email', email)
            .maybeSingle()
          if (data?.status === 'unsubscribed') alreadyUnsubscribed = true
        } catch {}
      }
    } catch {
      lookupFailed = true
    }
  }
  const failed = error || lookupFailed
  const temporaryError = errorParam === 'unavailable' || lookupFailed
  const valid = !!email
  const legacy = !isValidUnsubscribeToken(token)

  const navLinks = (
    <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', marginTop: 28 }}>
      <Link href="/" className="btn-secondary" style={{ width: 'auto', padding: '12px 24px', minHeight: 44 }}>Return Home</Link>
      <Link href="/collections" className="btn-primary" style={{ width: 'auto', padding: '12px 24px', minHeight: 44 }}>Browse Collections</Link>
    </div>
  )

  return (
    <div style={{ paddingTop: 'calc(var(--osr-nav-h, 68px) + 12px)', background: 'var(--cream)', minHeight: '100vh' }}>
      <div className="policy-wrap">
        <h1>Email preferences</h1>

        {done && (
          <div role="status">
            <p>You have been unsubscribed from One Silk Ribbon marketing emails.</p>
            <p>You will still receive transactional emails about orders you place, such as order confirmations and shipping notifications.</p>
            {navLinks}
          </div>
        )}

        {!done && failed && (
          <div role="alert">
            <p>
              {temporaryError
                ? 'We could not complete your unsubscribe request right now due to a temporary service issue. Please try again in a moment.'
                : 'We could not complete the unsubscribe request. The link may be incomplete or out of date.'}
            </p>
            <p>Please use the unsubscribe link in the most recent marketing email, or contact us at <a href="mailto:song@onesilkribbon.com">song@onesilkribbon.com</a>.</p>
            {navLinks}
          </div>
        )}

        {!done && !failed && !valid && (
          <div role="alert">
            <p>This unsubscribe link is invalid or incomplete.</p>
            <p>Please use the link in the most recent marketing email, or contact us at <a href="mailto:song@onesilkribbon.com">song@onesilkribbon.com</a> and we will remove you manually.</p>
            {navLinks}
          </div>
        )}

        {!done && !failed && valid && alreadyUnsubscribed && (
          <div role="status">
            <p><strong>{email}</strong> is already unsubscribed from One Silk Ribbon marketing emails.</p>
            <p>You will still receive transactional emails about orders you place, such as order confirmations and shipping notifications.</p>
            {navLinks}
          </div>
        )}

        {!done && !failed && valid && !alreadyUnsubscribed && (
          <>
            <p>Stop receiving marketing emails at <strong>{email}</strong>?</p>
            <p>You will still receive order confirmations, shipping notifications and replies to messages you send us.</p>
            <form action="/api/unsubscribe" method="post">
              <input type="hidden" name="token" value={token} />
              {legacy && <input type="hidden" name="email" value={email} />}
              <button type="submit" className="policy-button" style={{ minHeight: 44 }}>Unsubscribe me</button>
            </form>
          </>
        )}
      </div>
    </div>
  )
}
