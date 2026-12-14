// 管理端 smoke 测试。
// 公开用例不需要账号；登录后的用例只做只读浏览，不保存、不删除任何数据。
// 必须使用专用测试管理员，不要使用日常主账号；失败快照可能包含输入值。
// 登录后的用例只允许在本地或 staging 运行，绝不对生产站点使用后台账号。
//   E2E_ADMIN_EMAIL=... E2E_ADMIN_PASSWORD=... npm run test:e2e
// 如果提供 E2E_BASE_URL，会直接测试该地址，不再启动本地 dev server。
const { test, expect } = require('@playwright/test')

const base = process.env.E2E_BASE_URL || ''
const production = /onesilkribbon\.com/i.test(base)
const email = process.env.E2E_ADMIN_EMAIL
const password = process.env.E2E_ADMIN_PASSWORD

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

  test('stock table mode updates the URL and fetches data without reloading the admin route', async ({ page }) => {
    await page.goto('/admin/products')
    const stockMode = page.getByRole('radio', { name: '库存表格', exact: true })
    const routeRequests = []
    page.on('request', request => {
      if (new URL(request.url()).pathname === '/admin/products' && request.headers().rsc === '1') {
        routeRequests.push(request)
      }
    })

    const stockResponse = page.waitForResponse(response => {
      const url = new URL(response.url())
      return url.pathname === '/api/admin/products' && url.searchParams.get('view') === 'stock'
    })
    await stockMode.click()
    await expect(stockMode).toHaveAttribute('aria-checked', 'true')
    await expect(page).toHaveURL(/\/admin\/products\?view=stock$/)
    expect((await stockResponse).ok()).toBe(true)
    expect(routeRequests).toHaveLength(0)

    await page.reload()
    await expect(stockMode).toHaveAttribute('aria-checked', 'true')
  })
})
