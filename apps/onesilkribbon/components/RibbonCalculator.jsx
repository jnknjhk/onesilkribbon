'use client'
import { useState } from 'react'
import Link from 'next/link'

const PRESETS = [
  { id: 'bouquet', label: 'Bridal bouquet wrap & tails', perPieceM: 2.2, unitHint: 'bouquets', href: '/collections/hand-frayed-silk-ribbons', recommendation: 'Hand-frayed silk ribbon (3.5cm–5cm)' },
  { id: 'invitation', label: 'Wedding invitation belly band / bow', perPieceM: 0.45, unitHint: 'invitations', href: '/collections/hand-frayed-silk-ribbons', recommendation: 'Hand-frayed or 10mm vintage crinkle ribbon' },
  { id: 'gift', label: 'Gift box wrap & bow', perPieceM: 1.2, unitHint: 'gift boxes', href: '/collections/vintage-inspired-ribbons', recommendation: '10mm vintage crinkle or hand-frayed ribbon' },
  { id: 'place', label: 'Napkin / place setting tie', perPieceM: 0.65, unitHint: 'place settings', href: '/collections/hand-frayed-silk-ribbons', recommendation: 'Hand-frayed silk ribbon' },
  { id: 'embroidery', label: 'Silk ribbon embroidery motif', perPieceM: 0.5, unitHint: 'motifs', href: '/collections/fine-silk-ribbons', recommendation: 'Fine mulberry silk ribbon (2mm–13mm, 10m spool)' },
]

export default function RibbonCalculator() {
  const [presetId, setPresetId] = useState('invitation')
  const [count, setCount] = useState('25')
  const [customPerPiece, setCustomPerPiece] = useState('')
  const [allowancePct, setAllowancePct] = useState('15')

  const preset = PRESETS.find(p => p.id === presetId) || PRESETS[0]
  const qty = Math.max(1, parseInt(count, 10) || 1)
  const perPiece = parseFloat(customPerPiece) > 0 ? parseFloat(customPerPiece) : preset.perPieceM
  const allowance = Math.max(0, Math.min(50, parseFloat(allowancePct) || 0))
  const rawMetres = qty * perPiece
  const totalMetres = rawMetres * (1 + allowance / 100)
  const totalYards = totalMetres / 0.9144
  const tenMetreSpools = Math.ceil(totalMetres / 10)
  const fiveYardRolls = Math.ceil(totalYards / 5)
  // Hand-frayed silk ribbons are hand-torn across loom width: 114 cm (~1.12 m net) or 140 cm (~1.38 m net) per spool.
  const handFrayed114Spools = Math.ceil(totalMetres / 1.12)
  const handFrayed140Spools = Math.ceil(totalMetres / 1.38)

  return (
    <div style={{ marginTop: 28, padding: '24px 28px', background: '#fff', border: '1px solid var(--sand)' }}>
      <p style={{ fontSize: 10, letterSpacing: '.24em', textTransform: 'uppercase', color: 'var(--osr-gold)', margin: '0 0 8px' }}>
        Interactive Estimator
      </p>
      <h3 style={{ fontFamily: 'var(--font-display)', fontSize: 22, fontWeight: 300, color: 'var(--ink)', margin: '0 0 18px' }}>
        Estimate your ribbon length
      </h3>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 14, marginBottom: 18 }}>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 11, color: 'var(--osr-muted)' }}>
          <span>Project type</span>
          <select value={presetId} onChange={e => { setPresetId(e.target.value); setCustomPerPiece('') }} className="input" style={{ fontFamily: 'var(--font-body)' }}>
            {PRESETS.map(p => <option key={p.id} value={p.id}>{p.label}</option>)}
          </select>
        </label>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 11, color: 'var(--osr-muted)' }}>
          <span>Number of {preset.unitHint}</span>
          <input type="number" min="1" max="5000" value={count} onChange={e => setCount(e.target.value)} className="input" style={{ fontFamily: 'var(--font-body)' }} />
        </label>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 11, color: 'var(--osr-muted)' }}>
          <span>Metres per piece (optional override)</span>
          <input type="number" step="0.05" min="0.05" placeholder={String(preset.perPieceM)} value={customPerPiece} onChange={e => setCustomPerPiece(e.target.value)} className="input" style={{ fontFamily: 'var(--font-body)' }} />
        </label>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 11, color: 'var(--osr-muted)' }}>
          <span>Trimming &amp; test allowance (%)</span>
          <select value={allowancePct} onChange={e => setAllowancePct(e.target.value)} className="input" style={{ fontFamily: 'var(--font-body)' }}>
            <option value="0">0% (exact)</option>
            <option value="10">10% extra</option>
            <option value="15">15% extra (recommended)</option>
            <option value="20">20% extra</option>
          </select>
        </label>
      </div>
      <div aria-live="polite" style={{ padding: '16px 18px', background: 'var(--cream)', border: '1px solid var(--sand)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 16, flexWrap: 'wrap' }}>
        <div>
          <div style={{ fontFamily: 'var(--font-display)', fontSize: 24, color: 'var(--ink)' }}>
            {totalMetres.toFixed(1)} m <span style={{ fontSize: 15, color: 'var(--osr-muted)' }}>(≈ {totalYards.toFixed(1)} yards)</span>
          </div>
          <div style={{ fontSize: 12, color: 'var(--osr-muted)', marginTop: 4, lineHeight: 1.7 }}>
            Suggested pack: ~{tenMetreSpools} × 10m spool{tenMetreSpools > 1 ? 's' : ''} (fine silk), ~{fiveYardRolls} × 5 yd spool{fiveYardRolls > 1 ? 's' : ''} (vintage crinkle), or ~{handFrayed114Spools} × 114cm / ~{handFrayed140Spools} × 140cm spool{handFrayed140Spools > 1 ? 's' : ''} (hand-frayed). Recommended: {preset.recommendation}.
          </div>
        </div>
        <Link href={preset.href} style={{ fontSize: 11, letterSpacing: '.16em', textTransform: 'uppercase', color: 'var(--osr-gold)', textDecoration: 'underline', textUnderlineOffset: 4 }}>
          Browse matching ribbons →
        </Link>
      </div>
    </div>
  )
}
