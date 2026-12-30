'use client'
import { useEffect, useState } from 'react'
import { useAuth } from '@osr/core/lib/auth'
import { T, useLanguage } from '@/components/Language'
import { languageTag } from '@/lib/locale-paths'

function StarRow({ rating, size = 14 }) {
  const rounded = Math.round(Number(rating) || 0)
  return (
    <span className="review-stars" aria-label={`${rating} / 5`}>
      {[1, 2, 3, 4, 5].map(n => (
        <svg
          key={n}
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill={n <= rounded ? 'currentColor' : 'none'}
          stroke="currentColor"
          strokeWidth="1.5"
          aria-hidden="true"
        >
          <path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1 6.2L12 17.3 6.5 20.2l1-6.2L3 9.6l6.2-.9z" />
        </svg>
      ))}
    </span>
  )
}

function formatReviewDate(value, locale) {
  if (!value) return ''
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return ''
  try {
    return new Intl.DateTimeFormat(locale || 'en-GB', { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' }).format(d)
  } catch {
    return d.toISOString().slice(0, 10)
  }
}

export default function ProductReviews({ productId, defaultVariant = '', initialSummary = null }) {
  const { t, lang } = useLanguage()
  const { user } = useAuth()
  const reviews = initialSummary?.reviews || []
  const reviewCount = initialSummary?.reviewCount || reviews.length
  const averageRating = initialSummary?.averageRating || 0

  const [formOpen, setFormOpen] = useState(false)
  const [rating, setRating] = useState(5)
  const [authorName, setAuthorName] = useState(null)
  const [authorEmail, setAuthorEmail] = useState(null)
  const [authorLocation, setAuthorLocation] = useState('')
  const [orderNumber, setOrderNumber] = useState('')
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [website, setWebsite] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [submitted, setSubmitted] = useState(false)
  const [error, setError] = useState('')

  const effectiveName = authorName !== null ? authorName : (user?.name || '')
  const effectiveEmail = authorEmail !== null ? authorEmail : (user?.email || '')

  useEffect(() => {
    if (typeof window === 'undefined') return
    let prefillOrder = ''
    let shouldOpen = false
    try {
      const params = new URLSearchParams(window.location.search)
      prefillOrder = (params.get('order') || '').trim()
      shouldOpen = params.get('review') === '1' || Boolean(prefillOrder)
    } catch {}
    if (!shouldOpen) return
    const timer = setTimeout(() => {
      setFormOpen(true)
      if (prefillOrder) setOrderNumber(prev => prev || prefillOrder)
    }, 0)
    return () => clearTimeout(timer)
  }, [])

  if (!productId) return null

  async function handleSubmit(event) {
    event.preventDefault()
    if (submitting) return
    if (!effectiveName.trim() || body.trim().length < 3) {
      setError(t('Please enter your name and review.'))
      return
    }
    setSubmitting(true)
    setError('')
    try {
      const res = await fetch('/api/reviews', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          productId,
          rating,
          authorName: effectiveName.trim(),
          authorEmail: effectiveEmail.trim(),
          authorLocation: authorLocation.trim(),
          orderNumber: orderNumber.trim(),
          variantLabel: defaultVariant,
          title: title.trim(),
          body: body.trim(),
          website,
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || t('Could not submit review. Please try again.'))
      setSubmitted(true)
      setFormOpen(false)
      setAuthorName('')
      setAuthorEmail('')
      setAuthorLocation('')
      setOrderNumber('')
      setTitle('')
      setBody('')
    } catch (err) {
      setError(err?.message || t('Could not submit review. Please try again.'))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <section className="product-reviews" aria-labelledby="product-reviews-heading">
      <div className="product-reviews-inner">
        <div className="product-reviews-head">
          <div>
            <h2 id="product-reviews-heading"><T>Customer Reviews</T></h2>
            {reviewCount > 0 ? (
              <div className="product-reviews-summary">
                <StarRow rating={averageRating} size={15} />
                <strong>{averageRating.toFixed(1)}</strong>
                <span>{reviewCount === 1 ? t('1 review') : t('{count} reviews', { count: reviewCount })}</span>
              </div>
            ) : (
              <p className="product-reviews-empty"><T>Be the first to share your experience with this piece.</T></p>
            )}
          </div>
          {!submitted && (
            <button
              type="button"
              className="product-reviews-toggle"
              onClick={() => { setFormOpen(open => !open); setError('') }}
            >
              <T>{formOpen ? 'Cancel' : 'Write a Review'}</T>
            </button>
          )}
        </div>

        {submitted && (
          <p className="product-reviews-notice" role="status">
            <T>Thank you — your review has been submitted and will appear once approved by our studio.</T>
          </p>
        )}

        {formOpen && (
          <form className="product-review-form" onSubmit={handleSubmit}>
            <div className="product-review-field">
              <span><T>Rating</T></span>
              <div className="review-star-picker" role="radiogroup" aria-label={t('Rating')}>
                {[1, 2, 3, 4, 5].map(n => (
                  <button
                    key={n}
                    type="button"
                    role="radio"
                    aria-checked={rating === n}
                    aria-label={`${n} / 5`}
                    className={n <= rating ? 'is-filled' : undefined}
                    onClick={() => setRating(n)}
                  >
                    ★
                  </button>
                ))}
              </div>
            </div>

            <div className="product-review-grid">
              <input
                type="text"
                required
                maxLength={80}
                value={effectiveName}
                onChange={e => setAuthorName(e.target.value)}
                placeholder={t('Your name')}
                aria-label={t('Your name')}
              />
              <input
                type="text"
                maxLength={80}
                value={authorLocation}
                onChange={e => setAuthorLocation(e.target.value)}
                placeholder={t('City / Country (optional)')}
                aria-label={t('City / Country (optional)')}
              />
            </div>

            <div className="product-review-grid">
              <input
                type="text"
                maxLength={140}
                value={title}
                onChange={e => setTitle(e.target.value)}
                placeholder={t('Review title (optional)')}
                aria-label={t('Review title (optional)')}
              />
              <input
                type="text"
                maxLength={64}
                value={orderNumber}
                onChange={e => setOrderNumber(e.target.value)}
                placeholder={t('Order number (optional, for verified badge)')}
                aria-label={t('Order number (optional, for verified badge)')}
              />
            </div>

            <div className="product-review-grid">
              <input
                type="email"
                maxLength={200}
                value={effectiveEmail}
                onChange={e => setAuthorEmail(e.target.value)}
                placeholder={t('Order email (required for verified badge, never published)')}
                aria-label={t('Order email (required for verified badge, never published)')}
              />
            </div>

            <input
              type="text"
              tabIndex={-1}
              autoComplete="off"
              value={website}
              onChange={e => setWebsite(e.target.value)}
              style={{ position: 'absolute', left: '-9999px', width: 1, height: 1, opacity: 0 }}
              aria-hidden="true"
            />

            <textarea
              required
              minLength={3}
              maxLength={2000}
              rows={4}
              value={body}
              onChange={e => setBody(e.target.value)}
              placeholder={t('Your review')}
              aria-label={t('Your review')}
            />

            {error && <p className="product-review-error" role="alert">{error}</p>}

            <button type="submit" className="product-review-submit" disabled={submitting}>
              <T>{submitting ? 'Submitting…' : 'Submit Review'}</T>
            </button>
          </form>
        )}

        {reviews.length > 0 && (
          <ul className="product-review-list">
            {reviews.map(review => (
              <li key={review.id} className="product-review-card">
                <div className="product-review-card-top">
                  <StarRow rating={review.rating} size={13} />
                  {review.verified_purchase && (
                    <span className="review-verified-badge"><T>Verified Purchase</T></span>
                  )}
                  <span className="review-date">{formatReviewDate(review.created_at, languageTag(lang))}</span>
                </div>
                {review.title && <h3>{review.title}</h3>}
                <p className="product-review-body">{review.body}</p>
                {Array.isArray(review.photos) && review.photos.length > 0 && (
                  <div className="product-review-photos">
                    {review.photos.map((src, idx) => (
                      <a key={idx} href={src} target="_blank" rel="noopener noreferrer">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={src} alt={`${review.author_name} photo ${idx + 1}`} loading="lazy" />
                      </a>
                    ))}
                  </div>
                )}
                <div className="product-review-meta">
                  <strong>{review.author_name}</strong>
                  {review.author_location && <span> · {review.author_location}</span>}
                  {review.variant_label && <span> · {review.variant_label}</span>}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  )
}
