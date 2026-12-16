// 管理端 smoke 测试。
// 公开用例不需要账号；登录后的用例只做只读浏览，不保存、不删除任何数据。
// 必须使用专用测试管理员，不要使用日常主账号；失败快照可能包含输入值。
// 登录后的用例只允许在本地或 staging 运行，绝不对生产站点使用后台账号。
//   E2E_ADMIN_EMAIL=... E2E_ADMIN_PASSWORD=... npm run test:e2e
// 如果提供 E2E_BASE_URL，会直接测试该地址，不再启动本地 dev server。
const { test, expect } = require('@playwright/test')

const base = process.env.E2E_BASE_URL || ''
const production = /onesilkribbon\.com/i.test(base)
// CI 的 e2e-local job 使用一次性本地 Supabase 和已创建的测试管理员；
// 只有同时满足本地地址与 E2E_LOCAL_WRITE=1 时才回退到该测试账号。
const localBase = /^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?\/?$/i.test(base)
const localSupabase = /^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?\/?$/i.test(process.env.NEXT_PUBLIC_SUPABASE_URL || '')
const localEphemeral = process.env.E2E_LOCAL_WRITE === '1' && localBase && localSupabase
const email = process.env.E2E_ADMIN_EMAIL || (localEphemeral ? 'e2e-admin@example.test' : '')
const password = process.env.E2E_ADMIN_PASSWORD || (localEphemeral ? 'E2E-local-only-password-2026' : '')
if (process.env.E2E_REQUIRE_AUTH === '1' && (!email || !password)) {
  throw new Error('E2E_REQUIRE_AUTH=1 requires E2E_ADMIN_EMAIL/E2E_ADMIN_PASSWORD or a local ephemeral E2E database')
}

async function expectNoErrorBoundary(page) {
  await expect(page.getByText('An unexpected error occurred')).toHaveCount(0)
  await expect(page.getByText('SOMETHING WENT WRONG')).toHaveCount(0)
}

test.describe('public admin gate', () => {
  test('unauthenticated admin redirects to login', async ({ page }) => {
    await page.goto('/admin')
    await expect(page).toHaveURL(/\/admin-login/)
  })

  test('login form exposes labels and validates empty submit', async ({ page }) => {
    await page.goto('/admin-login')
    await expect(page.getByLabel('邮箱')).toBeVisible()
    await expect(page.getByLabel('密码')).toBeVisible()
    await page.getByRole('button', { name: '登录' }).click()
    await expect(page.locator('#admin-login-error')).toContainText('请填写邮箱和密码')
  })
})

test.describe('authenticated admin smoke', () => {
  test.describe.configure({ mode: 'serial', timeout: 120_000 })
  test.skip(production, 'Authenticated smoke tests must not run against production')
  test.skip(!email || !password, 'Set E2E_ADMIN_EMAIL and E2E_ADMIN_PASSWORD to run authenticated smoke tests')

  test.beforeEach(async ({ page }) => {
    page.setDefaultNavigationTimeout(60_000)
    await page.goto('/admin-login')
    await page.getByLabel('邮箱').fill(email)
    await page.getByLabel('密码').fill(password)
    await page.getByRole('button', { name: '登录' }).click()
    // 登录请求已经拿到密码后立刻清空输入框，避免失败快照把密码写进 test-results。
    await page.getByLabel('密码').fill('').catch(() => {})
    await expect(page).toHaveURL(/\/admin(\?.*)?$/, { timeout: 20_000 })
    await expect(page.getByRole('link', { name: /工作台/ })).toBeVisible()
  })

  test('workbench and main lists load without an error boundary', async ({ page }) => {
    await expect(page.getByText('最近订单')).toBeVisible()
    await expectNoErrorBoundary(page)

    for (const [path, heading] of [
      ['/admin/orders', '订单'],
      ['/admin/products', '商品'],
      ['/admin/customers', '客户'],
      ['/admin/content', '内容'],
      ['/admin/marketing', '营销'],
      ['/admin/settings', '设置'],
    ]) {
      await page.goto(path)
      await expect(page.getByRole('heading', { name: heading, level: 1 })).toBeVisible()
      await expectNoErrorBoundary(page)
    }
  })

  test('coupon modal traps focus and closes with Escape', async ({ page }) => {
    await page.goto('/admin/marketing')
    await page.getByRole('tab', { name: '优惠码' }).click()
    const trigger = page.getByRole('button', { name: '新建优惠码' })
    await trigger.click()

    const dialog = page.getByRole('dialog', { name: '新建优惠码' })
    await expect(dialog).toBeVisible()
    await expect(dialog.getByLabel('优惠码')).toBeFocused()

    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect(trigger).toBeFocused()
  })

  test('stock column expands SKU rows inline without leaving the product list', async ({ page }) => {
    await page.goto('/admin/products')
    await expect(page.getByRole('tab', { name: '库存', exact: true })).toHaveCount(0)
    const routeRequests = []
    page.on('request', request => {
      if (new URL(request.url()).pathname === '/admin/products' && request.headers().rsc === '1') {
        routeRequests.push(request)
      }
    })
    const toggle = page.locator('table button[aria-expanded]').first()
    await expect(toggle).toHaveAttribute('aria-expanded', 'false')
    const detailResponse = page.waitForResponse(response => {
      const url = new URL(response.url())
      return url.pathname === '/api/admin/products' && url.searchParams.has('id')
    })
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-expanded', 'true')
    await expect(page.locator('tr[data-expanded="true"]')).toBeVisible()
    expect((await detailResponse).ok()).toBe(true)
    await expect(page.getByLabel(/^库存 /).first()).toBeVisible()
    expect(routeRequests).toHaveLength(0)

    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  })

  test('legacy stock links redirect to the unified product list', async ({ page }) => {
    await page.goto('/admin/products?view=stock&status=warning&stockSort=qty')
    await expect(page).toHaveURL(/\/admin\/products\?status=warning$/)
    await expect(page.getByRole('heading', { name: '商品', level: 1 })).toBeVisible()
    await expect(page.getByRole('tab', { name: '库存', exact: true })).toHaveCount(0)
    await expectNoErrorBoundary(page)
  })

  test('product layout toggle stays inside the product list', async ({ page }) => {
    await page.goto('/admin/products')
    const tableLayout = page.getByRole('radio', { name: '表格', exact: true })
    const imageLayout = page.getByRole('radio', { name: '图片', exact: true })
    await expect(page.getByRole('radio', { name: '图片模式', exact: true })).toHaveCount(0)
    await expect(page.getByRole('radio', { name: '库存表格', exact: true })).toHaveCount(0)
    await expect(tableLayout).toHaveAttribute('aria-checked', 'true')

    await imageLayout.click()
    await expect(imageLayout).toHaveAttribute('aria-checked', 'true')
    await expect(page).toHaveURL(/\/admin\/products\?layout=grid$/)
    await page.reload()
    await expect(imageLayout).toHaveAttribute('aria-checked', 'true')

    await tableLayout.click()
    await expect(tableLayout).toHaveAttribute('aria-checked', 'true')
    await expect(page).toHaveURL(/\/admin\/products$/)
  })

  test('legacy cost view redirects to the standalone profit page', async ({ page }) => {
    await page.goto('/admin/products?view=cost&q=Chiffon&collection=silk-fabric')
    await expect(page).toHaveURL(/\/admin\/profit\?q=Chiffon&collection=silk-fabric$/)
    await expect(page.getByRole('heading', { name: '成本与利润', level: 1 })).toBeVisible()
    await expect(page.getByRole('link', { name: '成本与利润', exact: true })).toBeVisible()
    await expectNoErrorBoundary(page)
  })
})
