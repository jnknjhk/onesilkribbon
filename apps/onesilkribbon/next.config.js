const { withSentryConfig } = require('@sentry/nextjs/config')

const { ADMIN_REDIRECTS } = require('./admin/redirects')
const { DISPLAY_IMAGE_WIDTHS } = require('./lib/display-image-settings.mjs')

/** @type {import('next').NextConfig} */
const nextConfig = {
  poweredByHeader: false,
  transpilePackages: ['@osr/core'],
  experimental: {
    // Proxy buffers request bodies for every matched path; keep that bounded
    // (4MB media upload + multipart overhead) and reject oversized public
    // payloads in route handlers before parsing.
    proxyClientMaxBodySize: '6mb',
  },
  images: {
    loader: 'custom',
    loaderFile: './lib/display-image-loader.js',
    imageSizes: DISPLAY_IMAGE_WIDTHS.slice(0, 1),
    deviceSizes: DISPLAY_IMAGE_WIDTHS.slice(1),
  },
  async redirects() {
    return [
      // 没有商品目录列表页（导航逻辑是 首页 → 系列 → 商品），/products 本身只是
      // /products/[slug] 这个路由结构带出的一个天然但不存在的父路径，与其让它 404，
      // 不如直接 301 到系列页，接回"首页/系列/商品"这条预期的浏览路径
      { source: '/products', destination: '/collections', permanent: true },
      // Bespoke 和 Wholesale 合并成了一页，在路由层直接永久重定向到 /bespoke
      { source: '/wholesale', destination: '/bespoke', permanent: true },
      // 面料类目（satin 家族页）已下线，只保留具体布种页面；旧链接永久回到真丝面料总览
      { source: '/collections/silk-fabric/types/satin', destination: '/collections/silk-fabric', permanent: true },
      // 后台菜单合并后的旧地址（收藏夹、浏览器历史里的链接还能用）。不用 permanent：
      // 301 会被浏览器永久缓存，以后这些地址万一要复用就很麻烦
      ...ADMIN_REDIRECTS,
    ]
  },
  async headers() {
    // 每请求 CSP nonce 与 Content-Security-Policy-Report-Only 由 proxy.js 生成并写入
    // 请求/响应头（静态 headers 无法承载每请求 nonce）；这里保留全局安全头。
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains; preload' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
        ],
      },
      ...['/api/payment-confirmation','/api/paypal/capture','/api/stripe/cancel','/api/paypal/cancel','/api/order-status','/api/tracking','/api/auth/recovery','/api/auth/callback','/unsubscribe','/api/unsubscribe','/order-confirmed','/track-order','/login','/auth/:path*','/account/:path*'].map(source=>({
        source,headers:[{key:'Referrer-Policy',value:'no-referrer'}],
      })),
      {
        source: '/api/admin/:path*',
        headers: [
          { key: 'Cache-Control', value: 'private, no-store' },
          { key: 'Vary', value: 'Cookie' },
        ],
      },
    ]
  },
}

// Sentry 的 org/project 走环境变量，这样每个站点各自上报到自己的 Sentry 项目，
// 不配置时回退到 onesilkribbon（保持现有部署行为不变）
module.exports = withSentryConfig(nextConfig, {
  org:     process.env.SENTRY_ORG     || 'onesilkribbon',
  project: process.env.SENTRY_PROJECT || 'onesilkribbon',
  silent:  true,
  widenClientFileUpload: true,
  sourcemaps: { deleteSourcemapsAfterUpload: true },
  bundleSizeOptimizations: { excludeDebugStatements: true },
})
