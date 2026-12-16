// 后台写操作回归，默认跳过。只有在显式的 staging 环境才运行：
//
//   E2E_WRITE=1 \
//   E2E_BASE_URL=https://<staging-url> \
//   E2E_ADMIN_EMAIL=... E2E_ADMIN_PASSWORD=... \
//   npm run test:e2e
//
// 安全限制：拒绝 production（onesilkribbon.com）；localhost 只允许在
// 使用本地一次性 Supabase（E2E_LOCAL_WRITE=1 且 NEXT_PUBLIC_SUPABASE_URL 为本地地址）时写入，
// 避免误连开发者本机指向生产库的 dev server。
const { test, expect } = require('@playwright/test')

const base = process.env.E2E_BASE_URL || ''
const localBase = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/?$/i.test(base)
const localSupabase = /^https?:\/\/(localhost|127\.0\.0\.1)(?::\d+)?\/?$/i.test(process.env.NEXT_PUBLIC_SUPABASE_URL || '')
const localEphemeral = process.env.E2E_LOCAL_WRITE === '1' && localBase && localSupabase
const enabled = process.env.E2E_WRITE === '1' &&
  !!base &&
  !/onesilkribbon\.com/i.test(base) &&
  (!localBase || localEphemeral)
const email = process.env.E2E_ADMIN_EMAIL || (localEphemeral ? 'e2e-admin@example.test' : '')
const password = process.env.E2E_ADMIN_PASSWORD || (localEphemeral ? 'E2E-local-only-password-2026' : '')

test.describe('admin write flow (staging only)', () => {
  test.describe.configure({ mode: 'serial', timeout: 180_000 })
  test.skip(!enabled, 'Set E2E_WRITE=1 and E2E_BASE_URL to a staging URL (not production or localhost)')
  test.skip(!email || !password, 'Set E2E_ADMIN_EMAIL and E2E_ADMIN_PASSWORD')

  test.beforeEach(async ({ page }) => {
    page.setDefaultNavigationTimeout(60_000)
    await page.goto('/admin-login')
    await page.getByLabel('邮箱').fill(email)
    await page.getByLabel('密码').fill(password)
    await page.getByRole('button', { name: '登录' }).click()
    await page.getByLabel('密码').fill('').catch(() => {})
    await expect(page).toHaveURL(/\/admin(\?.*)?$/, { timeout: 20_000 })
  })

  test('create, list, update stock and delete a product through the real API', async ({ page }) => {
    const suffix = Date.now().toString(36)
    const name = `E2E Product ${suffix}`
    const slug = `e2e-product-${suffix}`
    let productId = null

    try {
      const created = await page.request.post('/api/admin/products', {
        data: {
          action: 'create',
          product: {
            name, slug, collection: 'fine-silk-ribbons', description: 'E2E test product',
            care_instructions: '', is_active: true, is_featured: false,
            images: [], attribute_config: [], specifications: [], sort_order: 0,
          },
          skus: [{
            sku_code: `E2E-${suffix}`, colour: 'Ivory', colour_hex: '#ffffff',
            width_mm: 7, length_m: 10, price_gbp: 10, stock_qty: 3, is_active: true,
            attributes: {}, images: [],
          }],
        },
      })
      expect(created.ok()).toBeTruthy()
      const createdBody = await created.json()
      productId = createdBody.id
      expect(productId).toBeTruthy()

      await page.goto(`/admin/products?q=${encodeURIComponent(slug)}`)
      await expect(page.getByText(name)).toBeVisible()

      const detail = await page.request.get(`/api/admin/products?id=${productId}`)
      expect(detail.ok()).toBeTruthy()
      const detailBody = await detail.json()
      expect(detailBody.product.slug).toBe(slug)
      expect(detailBody.skus.length).toBe(1)

      const updated = await page.request.post('/api/admin/products', {
        data: {
          action: 'update',
          product: detailBody.product,
          skus: [{ ...detailBody.skus[0], stock_qty: 5, loaded_stock_qty: detailBody.skus[0].stock_qty }],
          deletedSkuIds: [],
        },
      })
      expect(updated.ok()).toBeTruthy()

      const after = await page.request.get(`/api/admin/products?id=${productId}`)
      const afterBody = await after.json()
      expect(Number(afterBody.skus[0].stock_qty)).toBe(5)
    } finally {
      if (productId) {
        await page.request.post('/api/admin/products', {
          data: { action: 'delete', product: { id: productId } },
        })
      }
    }
  })

  test('create, reopen, edit stock, duplicate and delete a product through the editor UI', async ({ page }) => {
    const suffix = Date.now().toString(36)
    const name = `E2E UI Product ${suffix}`
    const createdIds = []
    try {
      await page.goto('/admin/products/new')
      await expect(page.getByRole('heading', { name: '新建商品' })).toBeVisible()
      await page.locator('input[placeholder="Mulberry Silk Ribbon"]').fill(name)
      await page.getByRole('button', { name: '添加规格' }).click()
      const variant = page.locator('[data-variant]').first()
      await expect(variant).toBeVisible()
      await variant.locator('input[type="number"]').nth(0).fill('12.50')
      await variant.locator('input[type="number"]').nth(1).fill('4')

      const created = page.waitForResponse(response =>
        response.url().includes('/api/admin/products') &&
        response.request().method() === 'POST' && response.ok())
      await page.getByRole('button', { name: '保存', exact: true }).click()
      await created
      await expect(page).toHaveURL(/\/admin\/products\/[0-9a-f-]{36}$/i, { timeout: 20_000 })
      const productId = page.url().split('/').pop()
      createdIds.push(productId)

      const detail = await (await page.request.get(`/api/admin/products?id=${productId}`)).json()
      expect(detail.product.name).toBe(name)
      expect(detail.product.slug).toMatch(/^e2e-ui-product-/)
      expect(detail.skus).toHaveLength(1)
      expect(Number(detail.skus[0].price_gbp)).toBe(12.5)
      expect(Number(detail.skus[0].stock_qty)).toBe(4)

      // 重新打开编辑页，修改库存并保存，再从数据库确认。
      await page.goto(`/admin/products/${productId}`)
      await expect(page.locator('input[placeholder="Mulberry Silk Ribbon"]')).toHaveValue(name, { timeout: 15_000 })
      const editVariant = page.locator('[data-variant]').first()
      await editVariant.locator('input[type="number"]').nth(1).fill('9')
      const updated = page.waitForResponse(response =>
        response.url().includes('/api/admin/products') &&
        response.request().method() === 'POST' && response.ok())
      await page.getByRole('button', { name: '保存', exact: true }).click()
      await updated
      await expect.poll(async () => {
        const response = await page.request.get(`/api/admin/products?id=${productId}`)
        return Number((await response.json()).skus[0].stock_qty)
      }).toBe(9)

      // 复制商品：必须生成一个新的、默认下架的副本。
      await page.getByText('高级设置 · 网址、复制和删除').click()
      await page.getByRole('button', { name: '复制商品' }).click()
      const duplicateDialog = page.getByRole('dialog', { name: '复制商品' })
      await expect(duplicateDialog).toBeVisible()
      await duplicateDialog.getByRole('button', { name: '复制', exact: true }).click()
      await page.waitForURL(url =>
        /^\/admin\/products\/[0-9a-f-]{36}$/i.test(url.pathname) &&
        url.pathname.split('/').pop() !== productId, { timeout: 20_000 })
      const copyId = page.url().split('/').pop()
      createdIds.push(copyId)
      const copy = await (await page.request.get(`/api/admin/products?id=${copyId}`)).json()
      expect(copy.product.is_active).toBe(false)
      expect(copy.product.name).toContain('(Copy)')
      expect(copy.skus).toHaveLength(1)
      expect(Number(copy.skus[0].stock_qty)).toBe(9)

      // 通过界面删除原商品；无订单历史时应物理删除。
      await page.goto(`/admin/products/${productId}`)
      await expect(page.locator('input[placeholder="Mulberry Silk Ribbon"]')).toHaveValue(name, { timeout: 15_000 })
      await page.getByText('高级设置 · 网址、复制和删除').click()
      await page.getByRole('button', { name: '删除这个商品' }).click()
      const deleteDialog = page.getByRole('dialog', { name: '删除商品' })
      await expect(deleteDialog).toBeVisible()
      await deleteDialog.getByRole('button', { name: '删除', exact: true }).click()
      await expect(page).toHaveURL(/\/admin\/products(\?.*)?$/, { timeout: 20_000 })
      await expect.poll(async () =>
        (await page.request.get(`/api/admin/products?id=${productId}`)).status()
      ).toBe(404)
      createdIds.splice(createdIds.indexOf(productId), 1)
    } finally {
      for (const id of createdIds) {
        await page.request.post('/api/admin/products', {
          data: { action: 'delete', product: { id } },
        })
      }
    }
  })
})
