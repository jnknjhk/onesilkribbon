export default function manifest() {
  return {
    name: 'One Silk Ribbon',
    short_name: 'One Silk Ribbon',
    description: 'Handmade mulberry silk ribbons for embroidery, bridal bouquets and gifts, plus silk fabric by the metre.',
    start_url: '/',
    display: 'standalone',
    background_color: '#F7F3EE',
    theme_color: '#1C1714',
    icons: [
      { src: '/icon-192x192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icon-512x512.png', sizes: '512x512', type: 'image/png' },
    ],
  }
}
