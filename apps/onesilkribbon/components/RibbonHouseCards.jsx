import { localPath } from '@/lib/locale-paths'
import { T } from '@/components/Language'
import Image from 'next/image'
import Link from 'next/link'
import Reveal from '@/components/home/Reveal'

export default function RibbonHouseCards({ houses, lang }) {
  return (
    <div className="osr-houses-grid">
      {houses.map((house, index) => (
        <Reveal key={house.slug} delay={index * 80}>
          <Link href={localPath(house.href,lang)} className="osr-house-card" aria-labelledby={'house-title-' + house.slug}>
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
                <span>{house.count} <T>{house.slug === 'vintage-inspired-ribbons' ? (house.count === 1 ? 'ribbon' : 'ribbons') : (house.count === 1 ? 'colourway' : 'colourways')}</T></span>
                <span><T>{house.note}</T></span>
              </div>
            </div>
          </Link>
        </Reveal>
      ))}
    </div>
  )
}
