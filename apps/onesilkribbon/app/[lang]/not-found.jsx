import LocalizedNotFoundView from '@/components/LocalizedNotFoundView'

export const metadata = {
  title: 'Page Not Found',
  robots: { index: false, follow: false },
}

export default function LocalizedNotFound() {
  return <LocalizedNotFoundView />
}
