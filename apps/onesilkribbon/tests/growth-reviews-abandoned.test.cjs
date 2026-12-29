const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const root = path.resolve(__dirname, '..')
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8')

test('productReturnPolicy declares MerchantReturnNotPermitted for cut-to-order silk fabric and 14 days for standard goods', async () => {
  const { productReturnPolicy } = await import('../lib/merchant-return-policy.js')

  const fabricPolicy = productReturnPolicy({ collection: 'silk-fabric' })
  assert.equal(fabricPolicy['@type'], 'MerchantReturnPolicy')
  assert.equal(fabricPolicy.returnPolicyCategory, 'https://schema.org/MerchantReturnNotPermitted')
  assert.equal(fabricPolicy.merchantReturnDays, undefined)

  const ribbonPolicy = productReturnPolicy({ collection: 'hand-frayed-silk-ribbons' })
  assert.equal(ribbonPolicy.returnPolicyCategory, 'https://schema.org/MerchantReturnFiniteReturnWindow')
  assert.equal(ribbonPolicy.merchantReturnDays, 14)

  assert.match(read('app/collections/[slug]/[productSlug]/page.jsx'), /const returnPolicy = productReturnPolicy\(product,\s*shippingCountryCodes\)/)
})

test('filterEligibleAbandonedOrders excludes paid, cooled-down, suppressed, unsubscribed, and duplicate emails', () => {
  const src = read('lib/abandoned-checkout.js')
  const start = src.indexOf('const ERASED_EMAIL')
  const end = src.indexOf('export async function findEligibleAbandonedCheckouts')
  const fnBody = src.slice(start, end).replace(/^export /gm, '')
  const { filterEligibleAbandonedOrders } = new Function('normalizeEmail', fnBody + '; return { filterEligibleAbandonedOrders }')(
    e => (typeof e === 'string' ? e.trim().toLowerCase() : ''),
  )

  const eligible = filterEligibleAbandonedOrders({
    pendingOrders: [
      { id: '1', order_number: 'OSR-1', customer_email: 'alice@example.com', created_at: '2026-12-27T08:00:00Z' },
      { id: '2', order_number: 'OSR-2', customer_email: 'Alice@Example.com', created_at: '2026-12-27T09:00:00Z' },
      { id: '3', order_number: 'OSR-3', customer_email: 'paid@example.com', created_at: '2026-12-27T08:00:00Z' },
      { id: '4', order_number: 'OSR-4', customer_email: 'reminded@example.com', created_at: '2026-12-27T08:00:00Z' },
      { id: '5', order_number: 'OSR-5', customer_email: 'suppressed@example.com', created_at: '2026-12-27T08:00:00Z' },
      { id: '6', order_number: 'OSR-6', customer_email: 'unsub@example.com', created_at: '2026-12-27T08:00:00Z' },
      { id: '7', order_number: 'OSR-7', customer_email: 'deleted-customer@invalid', created_at: '2026-12-27T08:00:00Z' },
    ],
    paidOrders: [
      { customer_email: 'paid@example.com', created_at: '2026-12-27T08:30:00Z' },
    ],
    recentRemindedOrders: [
      { customer_email: 'reminded@example.com' },
    ],
    suppressedEmails: new Set(['suppressed@example.com']),
    unsubscribedEmails: new Set(['unsub@example.com']),
  })

  assert.deepEqual(eligible.map(o => o.order_number), ['OSR-2'])
})

test('review validation, photo sanitization, rating summary, and storefront/admin wiring are sound', () => {
  const src = read('lib/reviews.js')
  const start = src.indexOf('const UUID_RE')
  const end = src.indexOf('export async function readApprovedProductReviews')
  const fnBody = src.slice(start, end).replace(/^export /gm, '')
  const { validateReviewInput, summarizeReviews, sanitizePhotoUrls } = new Function(
    fnBody + '; return { validateReviewInput, summarizeReviews, sanitizePhotoUrls }',
  )()

  const pid = '11111111-1111-4111-8111-111111111111'
  assert.ok(validateReviewInput({ productId: 'bad', authorName: 'A', rating: 5, body: 'Great' }).error)
  assert.ok(validateReviewInput({ productId: pid, authorName: 'A', rating: 6, body: 'Great' }).error)
  assert.ok(validateReviewInput({ productId: pid, authorName: 'A', rating: 5, body: 'Hi' }).error)

  const ok = validateReviewInput({
    productId: pid,
    authorName: 'Claire',
    authorLocation: 'London, UK',
    rating: 5,
    title: 'Lovely drape',
    body: 'The 19 momme ribbon felt wonderful on my bouquet.',
    photos: ['https://onesilkribbon.com/a.jpg', 'javascript:alert(1)', 'http://insecure.example/x.jpg'],
  })
  assert.equal(ok.error, undefined)
  assert.deepEqual(ok.value.photos, ['https://onesilkribbon.com/a.jpg'])
  assert.deepEqual(sanitizePhotoUrls(['/storage/pic.webp', '//evil.com/x.png']), ['/storage/pic.webp'])

  assert.deepEqual(summarizeReviews([]), { reviews: [], reviewCount: 0, averageRating: 0 })
  assert.equal(summarizeReviews([{ rating: 5 }, { rating: 4 }, { rating: 5 }]).averageRating, 4.7)

  const page = read('app/collections/[slug]/[productSlug]/page.jsx')
  assert.match(page, /productJsonLd\.aggregateRating = \{/)
  assert.match(page, /initialReviews=\{reviewSummary\}/)
  assert.match(read('app/collections/[slug]/[productSlug]/ProductClient.jsx'), /<ProductReviews/)
  assert.match(read('components/fabric/FabricProductClient.jsx'), /<ProductReviews/)
  assert.match(read('app/api/reviews/route.js'), /status: 'pending'/)
  assert.match(read('admin/shell/Tools.jsx'), /\['商品评价', '\/admin\/reviews', 'star'\]/)
  assert.match(read('admin/pages/marketing/MarketingPage.jsx'), /AbandonedTab/)
})
