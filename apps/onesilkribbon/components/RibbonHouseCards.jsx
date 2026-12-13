import { T } from '@/components/Language'
import Image from 'next/image'
import Link from 'next/link'
import Reveal from '@/components/home/Reveal'

export default function RibbonHouseCards({ houses }) {
  return (
    <div className="osr-houses-grid">
      {houses.map((house, index) => (
        <Reveal key={house.slug} delay={index * 80}>
          <Link href={house.href} className="osr-house-card" aria-labelledby={'house-title-' + house.slug}>
            <div className="osr-house-media">
              {house.image ? (
                <Image src={house.image} alt="" fill sizes="(max-width: 960px) 100vw, 33vw" style={{ objectFit: 'cover' }} />
              ) : (
                <div style={{ position: 'absolute', inset: 0, background: house.bg }} />
              )}
            </div>
            <div className="osr-house-body">
              <h3 id={'house-title-' + house.slug}><T>{house.label}</T></h3>
              <p><T>{house.blurb}</T></p>
              <div className="osr-house-meta">
                <span>{house.count} {house.slug === 'vintage-inspired-ribbons' ? (house.count === 1 ? 'ribbon' : 'ribbons') : (house.count === 1 ? 'colourway' : 'colourways')}</span>
                <span>{house.note}</span>
              </div>
            </div>
          </Link>
        </Reveal>
      ))}
    </div>
  )
}
