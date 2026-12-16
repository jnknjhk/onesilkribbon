import { defineConfig, globalIgnores } from 'eslint/config'
import nextVitals from 'eslint-config-next/core-web-vitals'
import js from '@eslint/js'
import globals from 'globals'

const nextFiles = ['**/*.{js,jsx,mjs,ts,tsx,mts,cts}']
const nodeGlobals = {
  ...globals.node,
  fetch: 'readonly',
  Headers: 'readonly',
  Request: 'readonly',
  Response: 'readonly',
  FormData: 'readonly',
  File: 'readonly',
  Blob: 'readonly',
  AbortSignal: 'readonly',
  AbortController: 'readonly',
  crypto: 'readonly',
  structuredClone: 'readonly',
}
const nodeRecommended = {
  ...js.configs.recommended.rules,
  // Surface unused code without blocking existing scripts/tests; undefined
  // identifiers and real errors remain hard failures.
  'no-unused-vars': ['warn', { args: 'none', caughtErrors: 'none', varsIgnorePattern: '^_' }],
  // Stylistic regex rule from eslint:recommended; existing tests use literal
  // multi-space regexes and this rule is unrelated to correctness here.
  'no-regex-spaces': 'off',
  // Next.js rule meant for app modules, not Node test harnesses that assign
  // a local variable named `module`.
  '@next/next/no-assign-module-variable': 'off',
  // Node scripts/core libraries have no Next.js pages directory.
  '@next/next/no-html-link-for-pages': 'off',
}

// React Hooks 7 strict rules are errors for new code. These files contain the
// pre-existing effect/ref patterns kept as an explicit warning baseline until
// they are refactored; remove entries as files are cleaned up.
const reactHookBaseline = [
  'admin/MediaPicker.jsx',
  'admin/lib/url-state.js',
  'admin/lib/use-customer-detail.js',
  'admin/pages/content/JournalEditor.jsx',
  'admin/pages/customers/CustomersPage.jsx',
  'admin/pages/marketing/CouponsTab.jsx',
  'admin/pages/orders/OrderDetail.jsx',
  'admin/pages/orders/OrdersList.jsx',
  'admin/pages/orders/PrintSlips.jsx',
  'admin/pages/products/ProductEditorPage.jsx',
  'admin/pages/products/ProductList.jsx',
  'admin/pages/products/ProductSkuTable.jsx',
  'admin/pages/settings/PaymentRecovery.jsx',
  'admin/pages/settings/SettingsPage.jsx',
  'admin/shell/AdminCounts.jsx',
  'admin/shell/AdminShell.jsx',
  'admin/shell/Tools.jsx',
  'admin/ui/index.jsx',
  'app/account/addresses/page.jsx',
  'app/account/orders/\\[id\\]/page.jsx',
  'app/checkout/page.jsx',
  'app/collections/\\[slug\\]/\\[productSlug\\]/ProductClient.jsx',
  'components/CookieBanner.jsx',
  'components/Language.jsx',
  'components/Navbar.jsx',
  'components/WelcomePopup.jsx',
  'lib/use-shipping-settings.js',
]

export default defineConfig([
  ...nextVitals,
  {
    files: nextFiles,
    rules: {
      'react-hooks/set-state-in-effect': 'error',
      'react-hooks/refs': 'error',
      'react-hooks/immutability': 'error',
    },
  },
  {
    files: reactHookBaseline,
    rules: {
      'react-hooks/set-state-in-effect': 'warn',
      'react-hooks/refs': 'warn',
      'react-hooks/immutability': 'warn',
    },
  },
  {
    name: 'osr-node-commonjs',
    files: ['**/*.cjs', 'tests/**/*.js', 'e2e/**/*.js', 'scripts/**/*.js'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'commonjs',
      globals: nodeGlobals,
    },
    rules: nodeRecommended,
  },
  {
    name: 'osr-node-modules',
    files: ['scripts/**/*.mjs', 'eslint.config.mjs', 'packages/core/**/*.js'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: nodeGlobals,
    },
    rules: nodeRecommended,
  },
  {
    name: 'osr-core',
    files: ['packages/core/**/*.js'],
    rules: {
      // Existing shared helpers intentionally swallow cleanup errors and strip
      // control characters with explicit ranges.
      'no-empty': ['error', { allowEmptyCatch: true }],
      'no-control-regex': 'off',
    },
  },
  globalIgnores([
    '.next/**',
    'out/**',
    'build/**',
    'test-results/**',
    'playwright-report/**',
    'blob-report/**',
    'backups/**',
    'outputs/**',
    'public/**',
  ]),
])
