'use client'

import { ProductName, T, useLanguage } from '@/components/Language'
import '../../app/fabric.css'
import Link from 'next/link'
import Image from 'next/image'
import { useEffect, useMemo, useState } from 'react'
import { useMarket } from '@/components/Market'
import { buildFabricFilters, EMPTY_FABRIC_FILTERS, filterFabricProducts, parseFabricFilters } from '@/lib/fabric'
import { localPath } from '@/lib/locale-paths'
import Reveal from '@/components/home/Reveal'
import { fabricTypePages } from '@/lib/fabric-seo'

const productHref = slug => `/collections/silk-fabric/${slug}`
const LEGACY_FAMILY_LABELS = { satin: 'Satin', twill: 'Twill' }

function FabricMedia({ src, alt, sizes, className = '' }) {
  if (!src) return <div className="fabric-media-fallback" aria-hidden="true" />
  return <Image src={src} alt={alt} fill sizes={sizes} className={className} style={{ objectFit: 'cover' }} />
}

export default function FabricCollectionClient({ products = [], initialOptions, initialFilters, locale = '' }) {
  const { money: formatGBP } = useMarket()
  const { t } = useLanguage()
  const fabricProducts = useMemo(() => (products || []).filter(product => product.fabric), [products])
  const options = useMemo(() => initialOptions ?? buildFabricFilters(fabricProducts), [initialOptions, fabricProducts])
  const [filters, setFilters] = useState(initialFilters ?? EMPTY_FABRIC_FILTERS)
  const [sort, setSort] = useState('default')
  const libraryPath = locale ? localPath('/collections/silk-fabric', locale) : '/collections/silk-fabric'
  const filterHref = (key, value) => `${libraryPath}?${key}=${encodeURIComponent(value)}#fabric-library`
  const typeHref = path => locale ? localPath(path, locale) : path
  const plural = (count, one, many) => t(count === 1 ? one : many, { count })

  useEffect(() => {
    const read = () => setFilters(parseFabricFilters(new URLSearchParams(window.location.search), options))
    if (!initialFilters) read()
    window.addEventListener('popstate', read)
    return () => window.removeEventListener('popstate', read)
  }, [initialFilters, options])

  const filtered = useMemo(() => {
    const base = filterFabricProducts(fabricProducts, filters)
    if (sort === 'default') return base
    const priceOf = item => Number(item.fabric?.catalogueOnly ? item.fabric?.cataloguePrice : item.fabric?.priceFrom) || 0
    return [...base].sort((a, b) => {
      if (sort === 'price-asc') return priceOf(a) - priceOf(b)
      if (sort === 'price-desc') return priceOf(b) - priceOf(a)
      return String(a.name || '').localeCompare(String(b.name || ''))
    })
  }, [fabricProducts, filters, sort])

  const update = next => {
    setFilters(next)
    const params = new URLSearchParams()
    for (const [key, value] of Object.entries(next)) if (value) params.set(key, value)
    const query = params.toString()
    window.history.replaceState(window.history.state, '', `${window.location.pathname}${query ? `?${query}` : ''}`)
  }

  const clear = () => update(EMPTY_FABRIC_FILTERS)

  const choose = (key, value) => {
    update({ ...EMPTY_FABRIC_FILTERS, [key]: value })
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    window.requestAnimationFrame(() => {
      document.getElementById('fabric-library')?.scrollIntoView({ block: 'start', behavior: reduced ? 'auto' : 'smooth' })
    })
  }

  const typePages = fabricTypePages.filter(page => options.types.some(type => type.id === page.id && type.count > 0))
  const active = [
    filters.type && { key: 'type', label: options.types.find(item => item.id === filters.type)?.label || LEGACY_FAMILY_LABELS[filters.type] || filters.type },
    filters.use && { key: 'use', label: options.uses.find(item => item.id === filters.use)?.label || filters.use },
    filters.weight && { key: 'weight', label: options.weights.find(item => item.id === filters.weight)?.label || filters.weight },
    filters.width && { key: 'width', label: options.widths.find(item => item.id === filters.width)?.label || filters.width },
    filters.colour && { key: 'colour', label: options.colours.find(item => item.id === filters.colour)?.label || filters.colour },
  ].filter(Boolean)

  if (fabricProducts.length === 0) {
    return (
      <div className="fabric-page">
        <section className="fabric-empty-room">
          <span className="osr-eyebrow"><T>Silk Fabric by the Metre</T></span>
          <h2><T>The fabric room is being prepared.</T></h2>
          <p><T>No cloth has been published yet. The room will appear in the shop navigation when the first fabric is listed.</T></p>
          <Link className="osr-textlink" href="/collections"><T>Back to collections</T></Link>
        </section>
      </div>
    )
  }

  return (
    <div className="fabric-page">
      {typePages.length > 0 && (
        <nav className="fabric-type-links" aria-label={t('Shop silk by fabric type')}>
          {typePages.map(page => <Link className="osr-textlink" key={page.id} href={typeHref(page.path)}><T>{page.title}</T></Link>)}
        </nav>
      )}
      <section className="fabric-ways" aria-labelledby="fabric-ways-title">
          <span className="osr-eyebrow"><T>Three ways in</T></span>
          <h2 className="osr-title osr-title--sm" id="fabric-ways-title"><T>Begin with the cloth, the use, or the weight.</T></h2>
          <div className="fabric-way-grid">
            <a className="fabric-way-card" href="#by-type">
              <span>01</span>
              <strong><T>By fabric type</T></strong>
              <small>
                {plural(options.types.length, '{count} type', '{count} types')}
                {options.types.length > 0
                  ? ` · ${options.types.slice(0, 3).map(type => t(type.label)).join(', ')}${options.types.length > 3 ? ` +${options.types.length - 3}` : ''}`
                  : ''}
              </small>
            </a>
            <a className="fabric-way-card" href="#by-use">
              <span>02</span>
              <strong><T>By use</T></strong>
              <small>{plural(options.uses.length, '{count} way to make', '{count} ways to make')}</small>
            </a>
            <a className="fabric-way-card" href="#by-weight">
              <span>03</span>
              <strong><T>By weight</T></strong>
              <small>{plural(options.weights.length, '{count} weight in momme', '{count} weights in momme')}</small>
            </a>
          </div>
        </section>

        {options.types.length > 0 && (
          <section className="fabric-section" id="by-type" aria-labelledby="fabric-type-title">
            <Reveal className="fabric-section-head">
              <div>
                <span className="osr-eyebrow">{t('Way in {number}', { number: '01' })}</span>
                <h2 id="fabric-type-title"><T>By fabric type</T></h2>
              </div>
              <p><T>Compare weights, widths and colours within each fabric type.</T></p>
            </Reveal>
            <div className="fabric-type-grid">
              {options.types.map((type, index) => (
                <Reveal key={type.id} className="fabric-type-card" delay={index * 60}>
                  <Link href={filterHref('type', type.id)} onClick={event => { event.preventDefault(); choose('type', type.id) }}>
                    <div className="fabric-type-media">
                      <FabricMedia src={type.image} alt={`${type.label} silk fabric`} sizes="(max-width: 700px) 100vw, (max-width: 1100px) 45vw, (max-width: 1440px) 29vw, 414px" />
                      <span className="osr-badge">{plural(type.count, '{count} cloth', '{count} cloths')}</span>
                    </div>
                    <h3><T>{type.label}</T></h3>
                    <span className="osr-textlink">{t('See {type}', { type: t(type.label) })}</span>
                  </Link>
                </Reveal>
              ))}
            </div>
          </section>
        )}

        {options.uses.length > 0 && (
          <section className="fabric-section" id="by-use" aria-labelledby="fabric-use-title">
            <Reveal className="fabric-section-head">
              <div>
                <span className="osr-eyebrow">{t('Way in {number}', { number: '02' })}</span>
                <h2 id="fabric-use-title"><T>By use</T></h2>
              </div>
              <p><T>Start with what you want to make. Each use opens a short list of cloths to compare.</T></p>
            </Reveal>
            <div className="fabric-use-grid">
              {options.uses.map((use, index) => (
                <Reveal key={use.id} delay={index * 50}>
                  <Link className="fabric-use-card" href={filterHref('use', use.id)} onClick={event => { event.preventDefault(); choose('use', use.id) }}>
                    <span>{String(index + 1).padStart(2, '0')}</span>
                    <div>
                      <h3><T>{use.label}</T></h3>
                      <p>{plural(use.count, '{count} suitable cloth', '{count} suitable cloths')}</p>
                    </div>
                  </Link>
                </Reveal>
              ))}
            </div>
          </section>
        )}

        {options.weights.length > 0 && (
          <section className="fabric-section" id="by-weight" aria-labelledby="fabric-weight-title">
            <Reveal className="fabric-section-head">
              <div>
                <span className="osr-eyebrow">{t('Way in {number}', { number: '03' })}</span>
                <h2 id="fabric-weight-title"><T>By weight</T></h2>
              </div>
              <p><T>Momme measures weight per area. The number tells you how much silk is in the cloth; the hand and drape tell you what it will do.</T></p>
            </Reveal>
            <div className="fabric-weight-list">
              {options.weights.map(weight => (
                <Link key={weight.id} className="fabric-weight-row" href={filterHref('weight', weight.id)} onClick={event => { event.preventDefault(); choose('weight', weight.id) }}>
                  <div className="fabric-weight-media">
                    <FabricMedia src={weight.image} alt={`${weight.label} silk fabric`} sizes="86px" />
                  </div>
                  <h3><T>{weight.label}</T></h3>
                  <strong><T>{weight.range}</T></strong>
                  <p><T>{weight.note}</T></p>
                  <span className="osr-textlink">{plural(weight.count, 'Browse {count} cloth', 'Browse {count} cloths')}</span>
                </Link>
              ))}
            </div>
          </section>
        )}

        <section className="fabric-library" id="fabric-library" aria-labelledby="fabric-library-title">
          <div className="fabric-filter-panel" role="group" aria-label={t('Filter fabrics')}>
            <div className="fabric-filter-head">
              <strong><T>Refine</T></strong>
              {active.length > 0 && <button type="button" onClick={clear}><T>Clear all</T></button>}
            </div>
            <FilterGroup label="Fabric type" options={options.types} value={filters.type} onToggle={value => update({ ...filters, type: filters.type === value ? '' : value })} />
            <FilterGroup label="Use" options={options.uses} value={filters.use} onToggle={value => update({ ...filters, use: filters.use === value ? '' : value })} />
            <FilterGroup label="Weight" options={options.weights} value={filters.weight} onToggle={value => update({ ...filters, weight: filters.weight === value ? '' : value })} />
            <FilterGroup label="Width" options={options.widths} value={filters.width} onToggle={value => update({ ...filters, width: filters.width === value ? '' : value })} />
            <FilterGroup label="Colour" options={options.colours} value={filters.colour} colour onToggle={value => update({ ...filters, colour: filters.colour === value ? '' : value })} />
          </div>

          <div className="fabric-results">
            <div className="fabric-active-bar">
              {active.length === 0
                ? <span>{plural(fabricProducts.length, 'Showing all {count} cloth', 'Showing all {count} cloths')}</span>
                : active.map(item => (
                  <button key={item.key} type="button" className="fabric-active-chip" onClick={() => update({ ...filters, [item.key]: '' })}>
                    <T>{item.label}</T><span aria-hidden="true">×</span>
                  </button>
                ))}
              {active.length > 0 && <button type="button" className="fabric-clear" onClick={clear}><T>Clear all</T></button>}
            </div>

            <div className="fabric-results-head">
              <div>
                <h2 id="fabric-library-title" aria-live="polite" aria-atomic="true">{plural(filtered.length, '{count} cloth', '{count} cloths')}</h2>
                <p>{active.length > 0 ? plural(active.length, '{count} filter applied', '{count} filters applied') : t('No filters applied')}</p>
              </div>
              <div className="coll-sort">
                <label htmlFor="fabric-sort"><T>Sort</T></label>
                <select id="fabric-sort" aria-label={t('Sort fabrics')} value={sort} onChange={e => setSort(e.target.value)}>
                  <option value="default"><T>Featured</T></option>
                  <option value="price-asc"><T>Price: Low to High</T></option>
                  <option value="price-desc"><T>Price: High to Low</T></option>
                  <option value="name"><T>Name A–Z</T></option>
                </select>
              </div>
            </div>

            {filtered.length === 0 ? (
              <div className="fabric-empty">
                <p><T>No cloth matches this combination.</T></p>
                <button type="button" className="osr-btn osr-btn--outline" onClick={clear}><T>Clear the filters</T></button>
              </div>
            ) : (
              <div className="fabric-grid">
                {filtered.map(product => (
                  <Link key={product.slug} className="fabric-card" href={productHref(product.slug)}>
                    <div className="fabric-card-media">
                      <FabricMedia src={product.fabric.image || product.images?.[0]} alt={product.name} sizes="(max-width: 700px) 100vw, (max-width: 960px) 45vw, (max-width: 1100px) 30vw, (max-width: 1440px) 22vw, 312px" />
                      <span className="osr-badge osr-badge--ink"><T>{product.fabric.catalogueOnly ? 'Catalogue preview' : 'Sold by the metre'}</T></span>
                    </div>
                    <div className="fabric-card-body">
                      <h3><ProductName id={product.id} name={product.name} /></h3>
                      <div className="fabric-card-specs">
                        <span><T>{product.fabric.type}</T></span>
                        {product.fabric.weight && <span>{product.fabric.weight}</span>}
                        {product.fabric.width && <span>{t('{width} wide', { width: product.fabric.width })}</span>}
                      </div>
                      {product.fabric.uses.length > 0 && (
                        <p>{t('Good for {uses}', { uses: product.fabric.uses.slice(0, 3).map(use => t(use)).join(' · ') })}{product.fabric.uses.length > 3 ? ` +${product.fabric.uses.length - 3}` : ''}</p>
                      )}
                      <div className="fabric-card-price">
                        {product.fabric.catalogueOnly
                          ? <>
                            {product.fabric.cataloguePrice > 0 && <strong>{formatGBP(product.fabric.cataloguePrice)} <T>per metre</T></strong>}
                            <span>{plural(product.fabric.colours.length, '{count} colour option', '{count} colour options')}</span>
                          </>
                          : <><strong>{product.fabric.priceFrom > 0 ? formatGBP(product.fabric.priceFrom) : '—'}</strong><span><T>per metre</T></span></>}
                      </div>
                    </div>
                  </Link>
                ))}
              </div>
            )}

            <p className="osr-note fabric-library-note">
              <T>Fabrics start at 1 m, with additional length in 0.1 m increments. Need a swatch or custom bolt?</T>{' '}
              <Link href="/bespoke" style={{ color: 'var(--osr-gold)', textDecoration: 'underline', textUnderlineOffset: 3 }}><T>Request a swatch or bespoke quote →</T></Link>
            </p>
          </div>
      </section>
    </div>
  )
}

function FilterGroup({ label, options, value, colour = false, onToggle }) {
  const { t } = useLanguage()
  if (options.length === 0) return null
  return (
    <div className="fabric-filter-group" role="group" aria-label={t(label)}>
      <p><T>{label}</T></p>
      <div className="fabric-filter-options">
        {options.map(option => (
          <button key={option.id} type="button" className={`fabric-chip ${colour ? 'fabric-chip--colour' : ''}`}
            aria-pressed={value === option.id} onClick={() => onToggle(option.id)}>
            {colour && option.hex && <i aria-hidden="true" style={{ background: option.hex }} />}
            <T>{option.label}</T>{typeof option.count === 'number' ? <small>{option.count}</small> : null}
          </button>
        ))}
      </div>
    </div>
  )
}
