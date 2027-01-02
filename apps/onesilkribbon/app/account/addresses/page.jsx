'use client'
import { storefrontCopy } from '@/lib/storefront-copy'
import { useState, useEffect, useCallback, useRef } from 'react'
import AccountLayout from '@osr/core/components/AccountLayout'
import { useAuth } from '@osr/core/lib/auth'
import { accountRequest } from '@/lib/account-request'
import { CHECKOUT_COUNTRIES as COUNTRIES, checkoutAdminAreaError, checkoutPostcodeError } from '@/lib/checkout-countries'

const EMPTY_FORM = { label: 'Home', first_name: '', last_name: '', line1: '', line2: '', city: '', postcode: '', country: 'GB', admin_area1: '', phone: '', is_default: false }

function Field({ label, id, children }) {
  return (
    <div>
      <label htmlFor={id} style={{ fontSize: 10, letterSpacing: '.22em', textTransform: 'uppercase', color: 'var(--deep)', display: 'block', marginBottom: 7 }}>{label}</label>
      {children}
    </div>
  )
}

const inputStyle = {
  width: '100%', padding: '11px 14px',
  fontSize: 13, fontFamily: 'var(--font-body)', boxSizing: 'border-box',
}

function AddressForm({ initial, onSave, onCancel, saving }) {
  const [form, setForm] = useState(() => {
    const rawCountry = typeof initial?.country === 'string' ? initial.country.trim().toUpperCase() : 'GB'
    const safeCountry = COUNTRIES.some(c => c.code === rawCountry) ? rawCountry : COUNTRIES[0].code
    return {
      ...EMPTY_FORM,
      ...(initial?.id ? { id: initial.id } : {}),
      label: typeof initial?.label === 'string' && initial.label.trim() ? initial.label.trim() : 'Home',
      first_name: initial?.first_name ?? '',
      last_name: initial?.last_name ?? '',
      line1: initial?.line1 ?? '',
      line2: initial?.line2 ?? '',
      city: initial?.city ?? '',
      postcode: initial?.postcode ?? '',
      country: safeCountry,
      admin_area1: initial?.admin_area1 ?? '',
      phone: initial?.phone ?? '',
      is_default: Boolean(initial?.is_default),
    }
  })
  const [fieldErrors, setFieldErrors] = useState({})
  const set = (k, v) => {
    setForm(f => ({ ...f, [k]: v }))
    setFieldErrors(prev => prev[k] ? { ...prev, [k]: '' } : prev)
  }
  const country = COUNTRIES.find(c => c.code === form.country) || COUNTRIES[0]
  const handleSubmit = (e) => {
    e.preventDefault()
    const nextErrors = {}
    if (!form.first_name?.trim()) nextErrors.first_name = 'Required'
    if (!form.last_name?.trim()) nextErrors.last_name = 'Required'
    if (!form.line1?.trim()) nextErrors.line1 = 'Required'
    if (!form.city?.trim()) nextErrors.city = 'Required'
    const postcodeErr = checkoutPostcodeError(country.code, form.postcode)
    if (postcodeErr) nextErrors.postcode = postcodeErr
    const adminErr = checkoutAdminAreaError(country.code, form.admin_area1)
    if (adminErr) nextErrors.admin_area1 = adminErr
    if (Object.keys(nextErrors).length > 0) {
      setFieldErrors(nextErrors)
      return
    }
    onSave(form)
  }
  const inp = (k, label, opts = {}) => (
    <Field label={label} id={`address-${k}`}>
      <input {...opts} id={`address-${k}`} name={k} value={form[k]} onChange={e => set(k, e.target.value)}
        aria-invalid={!!fieldErrors[k]}
        aria-describedby={fieldErrors[k] ? `address-${k}-error` : undefined}
        className="account-input"
        style={{ ...inputStyle, borderColor: fieldErrors[k] ? '#C0392B' : undefined }}
      />
      {fieldErrors[k] && <p id={`address-${k}-error`} role="alert" style={{ fontSize: 11, color: '#C0392B', marginTop: 4 }}>{fieldErrors[k]}</p>}
    </Field>
  )

  return (
    <form onSubmit={handleSubmit} noValidate style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <Field label="Label" id="address-label">
        <select id="address-label" value={form.label} onChange={e => set('label', e.target.value)} className="account-input" style={{ ...inputStyle, cursor: 'pointer' }}>
          {['Home', 'Work', 'Other', ...(form.label && !['Home', 'Work', 'Other'].includes(form.label) ? [form.label] : [])].map(l => <option key={l} value={l}>{l}</option>)}
        </select>
      </Field>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
        {inp('first_name', 'First Name', { autoComplete: 'given-name', required: true, maxLength: 100 })}
        {inp('last_name', 'Last Name', { autoComplete: 'family-name', required: true, maxLength: 100 })}
      </div>
      {inp('line1', 'Address Line 1', { autoComplete: 'address-line1', required: true, maxLength: 200 })}
      {inp('line2', 'Address Line 2 (optional)', { autoComplete: 'address-line2', maxLength: 200 })}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
        {inp('city', 'City', { autoComplete: 'address-level2', required: true, maxLength: 100 })}
        {inp('postcode', country.noPostcode ? 'Postcode (not required)' : 'Postcode', {
          autoComplete: 'postal-code',
          disabled: country.noPostcode,
          placeholder: country.noPostcode ? 'N/A' : country.postcodeTip,
          required: !country.noPostcode,
          maxLength: 32,
        })}
      </div>
      {country.adminAreaRequired && inp('admin_area1', country.adminAreaLabel, {
        autoComplete: 'address-level1', required: true, placeholder: `e.g. ${country.adminAreaTip}`, maxLength: 50,
      })}
      <Field label="Country" id="address-country">
        <select id="address-country" autoComplete="country" value={form.country} onChange={e => { setForm(f => ({ ...f, country: e.target.value, admin_area1: '' })); set('postcode', ''); setFieldErrors(prev => ({ ...prev, admin_area1: '', postcode: '' })) }} className="account-input" style={{ ...inputStyle, cursor: 'pointer' }}>
          {COUNTRIES.map(c => <option key={c.code} value={c.code}>{c.name}</option>)}
        </select>
      </Field>
      {inp('phone', 'Phone (optional)', { type: 'tel', autoComplete: 'tel', maxLength: 40 })}
      <label style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer', fontSize: 12, color: 'var(--deep)', minHeight: 44 }}>
        <input type="checkbox" checked={form.is_default} onChange={e => set('is_default', e.target.checked)} />
        Set as default address
      </label>
      <div style={{ display: 'flex', gap: 10, paddingTop: 4, flexWrap: 'wrap' }}>
        <button type="submit" disabled={saving} className="account-btn account-btn--primary" aria-busy={saving} style={{
          padding: '11px 24px', minHeight: 44,
          fontSize: 10, letterSpacing: '.2em',
          textTransform: 'uppercase', fontFamily: 'var(--font-body)',
        }}>
          {saving ? 'Saving…' : 'Save Address'}
        </button>
        <button type="button" onClick={onCancel} disabled={saving} className="account-btn account-btn--ghost" style={{
          padding: '11px 20px', minHeight: 44,
          fontSize: 10, letterSpacing: '.2em', textTransform: 'uppercase',
          fontFamily: 'var(--font-body)',
        }}>
          Cancel
        </button>
      </div>
    </form>
  )
}

export default function AddressesPage() {
  const { user, refreshSession } = useAuth()
  const userId = user?.id ?? null
  const userRef = useRef(user)
  useEffect(() => { userRef.current = user }, [user])
  const [addresses, setAddresses] = useState([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [mode, setMode] = useState(null) // null | 'add' | { edit: address }
  const [deleteId, setDeleteId] = useState(null)
  const [error, setError] = useState('')
  const [errorSource, setErrorSource] = useState('')
  const [confirmDeleteId, setConfirmDeleteId] = useState(null)
  const [settingDefaultId, setSettingDefaultId] = useState(null)
  const operation = useRef(false)

  const load = useCallback(async (signal, { silent = false } = {}) => {
    const activeUser = userRef.current
    if (!activeUser || !userId) return
    if (!silent) setLoading(true)
    setError('')
    setErrorSource('')
    try {
      const data = await accountRequest('/api/user/addresses', activeUser, { signal, refreshSession })
      if (!Array.isArray(data.addresses)) throw new Error('Unable to load saved addresses. Please try again.')
      if (!signal?.aborted) setAddresses(data.addresses)
    } catch (err) {
      if (!signal?.aborted) {
        setError(err.message || 'Unable to load saved addresses. Please try again.')
        setErrorSource('load')
      }
    } finally { if (!signal?.aborted) setLoading(false) }
  }, [userId])

  useEffect(() => {
    const controller = new AbortController()
    load(controller.signal)
    return () => controller.abort()
  }, [load])

  const saveAddress = async (form) => {
    if (!user || operation.current) return
    const countryCode = typeof form?.country === 'string' && form.country.trim() ? form.country.trim().toUpperCase() : 'GB'
    const adminError = checkoutAdminAreaError(countryCode, form?.admin_area1)
    if (adminError) {
      const label = COUNTRIES.find(c => c.code === countryCode)?.adminAreaLabel || 'State or Province'
      setError(adminError === 'Required' ? `Please enter a ${label.toLowerCase()}.` : adminError)
      setErrorSource('action')
      return
    }
    operation.current = true
    setSaving(true)
    setError('')
    setErrorSource('')
    try {
      await accountRequest('/api/user/addresses', user, {
        method: mode === 'add' ? 'POST' : 'PATCH',
        body: mode === 'add' ? form : { ...form, id: mode.edit.id },
        refreshSession,
      })
      setMode(null)
      await load()
    } catch (err) {
      setError(err.message || 'Address was not saved. Please try again.')
      setErrorSource('action')
    } finally { operation.current = false; setSaving(false) }
  }

  const remove = async (id, confirmed = false) => {
    if (!user || operation.current || (!confirmed && !window.confirm('Remove this saved address?'))) return
    operation.current = true
    setDeleteId(id)
    setError('')
    setErrorSource('')
    try {
      await accountRequest('/api/user/addresses', user, { method: 'DELETE', body: { id }, refreshSession })
      setAddresses(prev => prev.filter(a => a.id !== id))
      setConfirmDeleteId(null)
    } catch (err) {
      setError(err.message || 'Address was not removed. Please try again.')
      setErrorSource('action')
    } finally { operation.current = false; setDeleteId(null) }
  }

  const setAsDefault = async (addr) => {
    if (!user || operation.current || addr.is_default) return
    const countryCode = typeof addr?.country === 'string' && addr.country.trim() ? addr.country.trim().toUpperCase() : 'GB'
    if (checkoutAdminAreaError(countryCode, addr?.admin_area1)) {
      const label = COUNTRIES.find(c => c.code === countryCode)?.adminAreaLabel || 'State or Province'
      setMode({ edit: { ...addr, is_default: true } })
      setError(`Please add a ${label.toLowerCase()} to save this address as default.`)
      setErrorSource('action')
      return
    }
    operation.current = true
    setSettingDefaultId(addr.id)
    setError('')
    setErrorSource('')
    try {
      await accountRequest('/api/user/addresses', user, {
        method: 'PATCH',
        body: { ...addr, is_default: true },
        refreshSession,
      })
      await load(undefined, { silent: true })
    } catch (err) {
      setError(err.message || 'Could not update default address. Please try again.')
      setErrorSource('action')
    } finally { operation.current = false; setSettingDefaultId(null) }
  }

  return (
    <AccountLayout>
      <p style={{ fontSize: 10, letterSpacing: '.32em', textTransform: 'uppercase', color: 'var(--gold)', marginBottom: 8 }}>Account</p>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 28 }}>
        <h1 style={{ fontFamily: 'var(--font-display)', fontSize: 28, fontWeight: 300, color: 'var(--ink)' }}>Addresses</h1>
        {!mode && (
          <button onClick={() => setMode('add')} className="account-btn account-btn--primary" style={{
            padding: '9px 20px',
            fontSize: 10, letterSpacing: '.2em', textTransform: 'uppercase',
            fontFamily: 'var(--font-body)',
          }}>
            + Add New
          </button>
        )}
      </div>

      {error && <div role="alert" style={{ color: '#B91C1C', fontSize: 13, marginBottom: 20 }}>
        {error}
        {errorSource === 'load' && (
          <> <button type="button" onClick={() => load()} disabled={saving || !!deleteId} className="btn-text">Retry loading</button></>
        )}
      </div>}

      {/* 新增表单 */}
      {mode === 'add' && (
        <div style={{ background: '#fff', border: '1px solid var(--sand)', padding: '24px', marginBottom: 20 }}>
          <p style={{ fontSize: 11, letterSpacing: '.14em', textTransform: 'uppercase', color: 'var(--taupe)', marginBottom: 20 }}>New Address</p>
          <AddressForm onSave={saveAddress} onCancel={() => setMode(null)} saving={saving} />
        </div>
      )}

      {loading ? (
        <div style={{ padding: '60px 0', textAlign: 'center' }}>
          <div className="account-spinner" style={{ width: 20, height: 20, margin: '0 auto' }} />
        </div>
      ) : !error && addresses.length === 0 && mode !== 'add' ? (
        <div style={{ background: '#fff', border: '1px solid var(--sand)', padding: '48px 24px', textAlign: 'center' }}>
          <svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="var(--warm)" strokeWidth="1" style={{ margin: '0 auto 14px' }}>
            <path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0118 0z"/><circle cx="12" cy="10" r="3"/>
          </svg>
          <p style={{ fontSize: 13, color: 'var(--taupe)', marginBottom: 18 }}>No saved addresses yet.</p>
          <button onClick={() => setMode('add')} className="account-btn account-btn--primary" style={{ padding: '10px 24px', fontSize: 10, letterSpacing: '.2em', textTransform: 'uppercase', fontFamily: 'var(--font-body)' }}>
            Add an Address
          </button>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {addresses.map(addr => (
            <div key={addr.id} style={{ background: '#fff', border: `1px solid ${addr.is_default ? 'var(--gold)' : 'var(--sand)'}` }}>
              {/* 编辑模式 */}
              {mode?.edit?.id === addr.id ? (
                <div style={{ padding: '24px' }}>
                  <p style={{ fontSize: 11, letterSpacing: '.14em', textTransform: 'uppercase', color: 'var(--taupe)', marginBottom: 20 }}>Edit Address</p>
                  <AddressForm initial={mode.edit} onSave={saveAddress} onCancel={() => setMode(null)} saving={saving} />
                </div>
              ) : (
                <div className="address-card-head" style={{ padding: '18px 20px', display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 16, flexWrap: 'wrap' }}>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
                      <p style={{ fontSize: 10, letterSpacing: '.18em', textTransform: 'uppercase', color: 'var(--taupe)' }}>{storefrontCopy(addr.label)}</p>
                      {addr.is_default && (
                        <span style={{ fontSize: 9, letterSpacing: '.1em', textTransform: 'uppercase', color: 'var(--gold)', border: '1px solid var(--gold)', padding: '2px 7px', borderRadius: 2 }}>Default</span>
                      )}
                    </div>
                    <p style={{ fontSize: 13, color: 'var(--ink)', lineHeight: 1.8, overflowWrap: 'anywhere' }}>
                      {addr.first_name} {addr.last_name}<br />
                      {addr.line1}{addr.line2 ? `, ${addr.line2}` : ''}<br />
                      {addr.city}{addr.admin_area1 ? `, ${addr.admin_area1}` : ''}{addr.postcode ? `, ${addr.postcode}` : ''}<br />
                      {COUNTRIES.find(c => c.code === addr.country)?.name || addr.country}
                    </p>
                    {addr.phone && <p style={{ fontSize: 11, color: 'var(--taupe)', marginTop: 6, overflowWrap: 'anywhere' }}>{addr.phone}</p>}
                  </div>
                  <div className="address-actions" style={{ display: 'flex', gap: 8, flexShrink: 0, flexWrap: 'wrap' }}>
                    {!addr.is_default && confirmDeleteId !== addr.id && (
                      <button
                        type="button"
                        onClick={() => setAsDefault(addr)}
                        disabled={settingDefaultId === addr.id}
                        className="account-action"
                        style={{ minHeight: 44, padding: '10px 14px', fontSize: 10, letterSpacing: '.14em', textTransform: 'uppercase', fontFamily: 'var(--font-body)', color: 'var(--osr-gold)' }}
                      >
                        {settingDefaultId === addr.id ? 'Saving…' : 'Set Default'}
                      </button>
                    )}
                    {confirmDeleteId === addr.id ? (
                      <>
                        <button
                          type="button"
                          onClick={() => remove(addr.id, true)}
                          disabled={deleteId === addr.id}
                          className="account-action account-action--danger"
                          style={{ minHeight: 44, padding: '10px 14px', fontSize: 10, letterSpacing: '.14em', textTransform: 'uppercase', fontFamily: 'var(--font-body)', color: '#fff', background: '#B91C1C', borderColor: '#B91C1C' }}
                        >
                          {deleteId === addr.id ? 'Removing…' : 'Confirm Remove'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          disabled={deleteId === addr.id}
                          className="account-action"
                          style={{ minHeight: 44, padding: '10px 14px', fontSize: 10, letterSpacing: '.14em', textTransform: 'uppercase', fontFamily: 'var(--font-body)', color: 'var(--deep)' }}
                        >
                          Cancel
                        </button>
                      </>
                    ) : (
                      <>
                        <button type="button" onClick={() => setMode({ edit: addr })} className="account-action" style={{ minHeight: 44, padding: '10px 16px', fontSize: 10, letterSpacing: '.14em', textTransform: 'uppercase', fontFamily: 'var(--font-body)', color: 'var(--deep)' }}>
                          Edit
                        </button>
                        <button type="button" onClick={() => setConfirmDeleteId(addr.id)} disabled={deleteId === addr.id} className="account-action account-action--danger" style={{ minHeight: 44, padding: '10px 16px', fontSize: 10, letterSpacing: '.14em', textTransform: 'uppercase', fontFamily: 'var(--font-body)', color: '#B91C1C' }}>
                          Remove
                        </button>
                      </>
                    )}
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </AccountLayout>
  )
}
