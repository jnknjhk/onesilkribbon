export default function robots() {
  return {
    rules: [
      {
        userAgent: '*',
        // Keep the Merchant Center product feed explicitly crawlable even
        // though the rest of /api stays disallowed.
        allow: ['/', '/api/google-feed'],
        // Utility pages must be crawlable so engines can read their noindex tags.
        disallow: ['/api/'],
      },
    ],
    sitemap: 'https://onesilkribbon.com/sitemap.xml',
  }
}
