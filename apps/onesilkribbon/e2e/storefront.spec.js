const { test, expect: baseExpect } = require('@playwright/test')
const expect = baseExpect.configure({ timeout: 15000 })

test.use({ serviceWorkers: 'block', locale: 'en-GB' })

const collection = '/collections/fine-silk-ribbons'

async function checkImage(image) {
  await image.scrollIntoViewIfNeeded()
  await expect(image).toBeVisible()
  await expect.poll(() => image.evaluate(img => img.complete && img.naturalWidth > 0),
    { message: 'Product image did not load', timeout: 15000 }).toBe(true)
}

async function chooseRibbon(page, sampled = []) {
  const cards = page.locator('a.coll-card')
  await expect(cards.first()).toBeVisible()
  const candidates = Math.min(3, await cards.count())
  for (let i = 0; i < candidates; i++) {
    const card = cards.nth(i)
    await checkImage(card.locator('img'))
    const name = await card.locator('h3').innerText()
    sampled.push(name)
    await card.click()
    await expect(page.locator('h1.product-title')).toHaveText(name)
    const optionEl = page.locator('#product-option-0')
    await expect(optionEl).toBeVisible()
    const tag = await optionEl.evaluate(el => el.tagName)
    let initial = ''
    let options = []
    if (tag === 'SELECT') {
      initial = await optionEl.inputValue()
      options = await optionEl.locator('option:enabled').evaluateAll(nodes =>
        nodes.map(node => node.value).filter(value => value && value !== '__placeholder__'))
    } else {
      initial = (await optionEl.locator('button[aria-pressed="true"]').first().getAttribute('data-value').catch(() => '')) || ''
      options = await optionEl.locator('button.product-option-pill').evaluateAll(nodes =>
        nodes.map(node => node.getAttribute('data-value') || '').filter(Boolean))
    }
    expect(options.length).toBeGreaterThan(0)
    // 优先切换到非默认宽度。只有明确显示售罄才换规格或商品。
    const add = page.locator('.product-add')
    const widths = options.filter(value => value !== initial)
    if (options.includes(initial)) widths.push(initial)
    for (const width of widths) {
      if (tag === 'SELECT') {
        await optionEl.selectOption(width)
      } else {
        await optionEl.locator('button.product-option-pill').filter({ has: page.locator('span', { hasText: new RegExp(`^${width.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) }) }).first().click()
      }
      await expect(page.locator('.selection-summary').getByText(width, { exact: true })).toBeVisible()
      if ((await add.textContent()).trim() === 'Sold Out') continue
      await expect(add).toBeEnabled()
      await checkImage(page.locator('.main-wrap img').first())
      const price = await page.locator('.selection-summary').getByText('Items total', { exact: true }).locator('..').locator('dd').innerText()
      expect(price).toMatch(/^£\d+\.\d{2}$/)
      expect(Number(price.slice(1))).toBeGreaterThan(0)
      await add.click()
      return { name, width, price }
    }
    if (i + 1 < candidates) await page.goto(collection)
  }
  return null
}

function amount(panel, label) {
  return panel.getByText(label, { exact: true }).locator('..').locator('span').last()
}

function pence(value) {
  return value === 'Free' ? 0 : Number(value.replace(/[£.]/g, ''))
}

async function checkShoppingFlow({ page, context, baseURL }) {
  test.setTimeout(90000)
  const blocked = []
  const site = new URL(baseURL).origin
  // 只浏览和操作本地购物篮。即使页面行为变化，也不允许下单或请求支付接口。
  await context.route('**/*', route => {
    const request = route.request()
    const url = new URL(request.url())
    const payment = /^\/api\/(stripe|paypal|payment-confirmation)(\/|$)/.test(url.pathname)
    if (payment || !['GET', 'HEAD'].includes(request.method())) {
      if (url.origin === site || payment) blocked.push(request.method() + ' ' + url.pathname)
      return route.abort()
    }
    return route.continue()
  })

  await test.step('Open the ribbon collection from the homepage', async () => {
    await page.goto('/', { waitUntil: 'domcontentloaded' })
    await page.getByRole('button', { name: 'Decline', exact: true }).click()
    // Keep the UK checkout regression independent of the runner's region.
    const market = page.getByRole('button', { name: /Delivery country and currency/ })
    await market.click()
    await page.getByRole('combobox', { name: 'Deliver to', exact: true }).selectOption('GB')
    await page.getByRole('button', { name: 'Apply preferences' }).click()
    await expect(market).toHaveAccessibleName(/GB \/ GBP/)
    await page.locator('a.osr-house-card[href="' + collection + '"]').click()
    await expect(page).toHaveURL(new URL(collection, baseURL).href)
  })
  const sampled = []
  const item = await test.step('Check photos, select a width and add one ribbon', () => chooseRibbon(page, sampled))
  if (!item) {
    // 商品售罄/改名属于线上目录状态，不是前端回归；输出抽样结果后跳过购物篮断言。
    test.skip(true, `No in-stock width found on the sampled fine silk ribbons: ${sampled.join(', ') || 'none'}`)
    return
  }
  const basket = page.getByRole('dialog', { name: 'Your basket' })
  await expect(basket).toBeVisible()
  await expect(basket).toContainText(item.name)
  await expect(basket.getByText(item.width, { exact: true })).toBeVisible()
  await expect(basket.locator('.cart-quantity span')).toHaveText('1')
  await expect(amount(basket, 'Subtotal')).toHaveText(item.price)
  await expect(amount(basket, 'Total')).toHaveText(/^£\d+\.\d{2}$/, { timeout: 18000 })
  const total = await amount(basket, 'Total').innerText()
  const shipping = await amount(basket, 'Shipping · GB').innerText()
  expect(shipping).toMatch(/^(Free|£\d+\.\d{2})$/)
  expect(pence(total)).toBe(pence(item.price) + pence(shipping))

  await test.step('Check the guest form, item and delivery charges without paying', async () => {
    await basket.getByRole('link', { name: 'Proceed to Checkout' }).click()
    await expect(page).toHaveURL(new URL('/checkout', baseURL).href)
    await expect(page.getByRole('heading', { name: 'Checkout', exact: true })).toBeVisible()
    await expect(page.locator('#checkout-email')).toBeEditable()
    const summary = page.locator('#checkout-summary')
    await expect(summary).toContainText(item.name)
    await expect(summary.getByText(item.width, { exact: true })).toBeVisible()
    await expect(summary.locator('.cart-badge')).toHaveText('1')
    await expect(amount(summary, 'Subtotal (UK VAT included)')).toHaveText(item.price)
    await expect(amount(summary, 'Shipping')).toHaveText(shipping, { timeout: 18000 })
    await expect(amount(summary, 'Total')).toHaveText(total)
    expect(blocked).toEqual([])
  })
}

test('desktop guest can add a ribbon and reach checkout', checkShoppingFlow)

test.describe('mobile storefront', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
  test('mobile guest can add a ribbon and reach checkout', checkShoppingFlow)
})

test('language switches persist without changing the chosen delivery region', async ({ page }) => {
  await page.route('**/*',r => ['GET','HEAD'].includes(r.request().method()) ? r.continue() : r.abort())
  await page.goto(collection,{ waitUntil:'domcontentloaded' })
  await page.getByRole('button',{ name:'Decline',exact:true }).click()
  // The trigger's aria-label is translated after switching to French; locate it
  // by its stable navigation container and dialog-popup semantics instead.
  const trigger = page.locator('nav.site-nav button[aria-haspopup="dialog"]')
  await trigger.click()
  const dialog = page.locator('dialog[open]')
  await dialog.getByRole('combobox',{ name:'Deliver to',exact:true }).selectOption('GB')
  await dialog.getByRole('button',{ name:'Apply preferences' }).click()
  await trigger.click()
  await dialog.getByLabel('Language',{ exact:true }).selectOption('fr')
  await dialog.getByRole('button',{ name:'Apply preferences' }).click()
  await expect(page.locator('html')).toHaveAttribute('lang','fr')
  await page.reload({ waitUntil:'domcontentloaded' })
  await expect(page.locator('html')).toHaveAttribute('lang','fr')
  await expect(trigger).toHaveAccessibleName(/GB \/ GBP/)
  await expect(page.locator('a.coll-card').first()).toContainText('£')
})

test('silk fabric collection and its first product page load read-only', async ({ page }) => {
  test.setTimeout(60000)
  await page.route('**/*', r => ['GET', 'HEAD'].includes(r.request().method()) ? r.continue() : r.abort())
  await page.goto('/collections/silk-fabric', { waitUntil: 'domcontentloaded' })
  const decline = page.getByRole('button', { name: 'Decline', exact: true })
  if (await decline.isVisible().catch(() => false)) await decline.click()
  await expect(page.locator('h1')).toBeVisible()
  const cards = page.locator('a.fabric-card')
  if (await cards.count() === 0) {
    test.skip(true, 'Silk Fabric collection currently has no active products')
    return
  }
  const withImage = cards.filter({ has: page.locator('img') }).first()
  const card = (await withImage.count()) ? withImage : cards.first()
  if (await card.locator('img').count()) await checkImage(card.locator('img').first())
  await card.click()
  await expect(page).toHaveURL(/\/collections\/silk-fabric\//)
  await expect(page.locator('h1')).toBeVisible()
  await expect(page.getByText('An unexpected error occurred')).toHaveCount(0)
  await expect(page.getByText('SOMETHING WENT WRONG')).toHaveCount(0)
})
