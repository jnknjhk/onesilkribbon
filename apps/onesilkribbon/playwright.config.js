const fs = require('node:fs')
const path = require('node:path')
const { defineConfig, devices } = require('@playwright/test')

// Production smoke must not leave traces or screenshots: an artifact can
// contain session cookies or customer data, and CI logs are widely visible.
const prodSmoke = process.env.E2E_PROD_SMOKE === '1'
const baseURL = process.env.E2E_BASE_URL || ''

// Local `npm run test:e2e` starts `next dev`, which loads env files in this
// order: .env.development.local, .env.local, .env.development, .env (existing
// process.env values win). In this project those files can point at the
// production Supabase project, so refuse to start the dev server against a
// remote database unless explicitly allowed.
const DEV_ENV_FILES = ['.env.development.local', '.env.local', '.env.development', '.env']

function envValueFromText(text, key) {
  let value
  for (const rawLine of text.replace(/\r\n?/g, '\n').split('\n')) {
    const line = rawLine.trimStart()
    if (!line || line.startsWith('#')) continue
    const match = line.match(/^(?:export\s+)?([\w.-]+)\s*=\s*(.*)$/)
    if (!match || match[1] !== key) continue
    let raw = match[2].trim()
    const quote = raw[0]
    if (quote === '"' || quote === "'" || quote === '`') {
      const end = raw.indexOf(quote, 1)
      if (end !== -1) raw = raw.slice(1, end)
    } else {
      raw = raw.replace(/\s+#.*$/, '')
    }
    value = raw.trim()
  }
  return value
}

function configuredSupabaseUrl(env = process.env, dir = __dirname) {
  if (Object.prototype.hasOwnProperty.call(env, 'NEXT_PUBLIC_SUPABASE_URL')) {
    return String(env.NEXT_PUBLIC_SUPABASE_URL ?? '').trim()
  }
  for (const file of DEV_ENV_FILES) {
    let text
    try {
      text = fs.readFileSync(path.join(dir, file), 'utf8')
    } catch { /* optional local env file */ continue }
    const value = envValueFromText(text, 'NEXT_PUBLIC_SUPABASE_URL')
    if (value !== undefined) return value
  }
  return ''
}

const isLocalSupabaseUrl = url =>
  /^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?\/?$/i.test(url)

const supabaseUrl = configuredSupabaseUrl()
const localSupabase = !supabaseUrl || isLocalSupabaseUrl(supabaseUrl)
if (!baseURL && !localSupabase && process.env.E2E_ALLOW_PRODUCTION !== '1') {
  throw new Error(
    `Refusing to start local E2E dev server against remote Supabase (${supabaseUrl}). ` +
    'Set E2E_BASE_URL to a staging/local server, use a local Supabase URL, or set ' +
    'E2E_ALLOW_PRODUCTION=1 for an explicit read-only run.'
  )
}

const config = defineConfig({
  testDir: './e2e',
  timeout: 30_000,
  expect: { timeout: 5_000 },
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  reporter: process.env.CI
    ? (prodSmoke ? [['github']] : [['github'], ['html', { open: 'never' }]])
    : 'list',
  use: {
    baseURL: baseURL || 'http://localhost:3000',
    trace: prodSmoke ? 'off' : 'on-first-retry',
    screenshot: prodSmoke ? 'off' : 'only-on-failure',
    video: 'off',
  },
  // Windows 本机默认复用已安装的 Chrome，避免受限网络里下载 Playwright 浏览器；
  // Linux/CI 用 Playwright 自带的 Chromium（ci.yml 里 `playwright install chromium`）。
  // 需要时可用 PLAYWRIGHT_CHANNEL=msedge 覆盖。
  projects: [{
    name: 'chromium',
    use: {
      ...devices['Desktop Chrome'],
      ...(process.env.PLAYWRIGHT_CHANNEL || process.platform === 'win32'
        ? { channel: process.env.PLAYWRIGHT_CHANNEL || 'chrome' }
        : {}),
    },
  }],
  webServer: baseURL ? undefined : {
    command: 'npm run dev',
    url: 'http://localhost:3000',
    reuseExistingServer: process.env.E2E_REUSE === '1',
    timeout: 120_000,
  },
})

// Non-enumerable so Playwright's config validation ignores it.
Object.defineProperty(config, '__testEnvGuard', {
  value: { configuredSupabaseUrl, isLocalSupabaseUrl },
})
module.exports = config
