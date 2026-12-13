import { supabaseAdmin as db } from '@osr/core/lib/supabase'
import { targets, validTranslation, productTitle } from './languages.js'
import { getFaqs } from '../app/faq/faq-data.js'
import { COLLECTIONS } from './collections.js'
import { catalog } from './translation-catalog.js'
import { storefrontCopy } from './storefront-copy.js'

export const languageKey = lang => 'store_translations_v1_' + lang
export async function dictionary(lang) {
  const index = targets.indexOf(lang)
  if (index < 0) throw new Error('Unsupported locale')
  const { data, error } = await db.from('settings').select('value').eq('key', languageKey(lang)).maybeSingle()
  if (error) throw error
  const doc = data ? JSON.parse(data.value) : { revision: null, overrides: {} }
  const defaults = Object.fromEntries(catalog.map(([,source,...values]) => [source, values[index]]))
  return { ...doc, defaults, entries: { ...defaults, ...doc.overrides } }
}

export async function translationEditor(lang) {
  const { defaults, entries, revision, overrides } = await dictionary(lang)
  const rows = catalog.map(([group,source]) => ({ id:source, group, source, base:defaults[source] }))
  function addSource(group,source) {
    if (source && !rows.some(row => row.id === source)) rows.push({ id:source, group, source, base:'' })
  }
  for (const collection of COLLECTIONS) addSource('系列说明',collection.desc)
  // Dynamic FAQ answers must keep using the current delivery settings.
  for (const group of getFaqs('')) {
    for (const item of group.items) {
      addSource('常见问题',item.q)
      if (!item.dynamic) addSource('常见问题',item.a)
    }
  }
  for (let start = 0; ; start += 250) {
    const { data, error } = await db.from('products').select('id,name,description').eq('is_active',true)
      .order('id').range(start,start + 249)
    if (error) throw error
    for (const product of data) {
      const name = storefrontCopy(product.name)
      const base = productTitle(entries, product.id, name, true)
      rows.push({ id:'name:' + product.id, group:'商品名称', source:name, base:base === name ? '' : base })
      if (product.description) rows.push({ id:'description:' + product.id, group:'商品介绍', title:name,
        source:storefrontCopy(product.description), base:'' })
    }
    if (data.length < 250) break
  }
  return { rows, revision, overrides }
}

export function applyChanges(editor, changes) {
  const known = new Map(editor.rows.map(row => [row.id,row]))
  const overrides = { ...editor.overrides }
  if (!changes || typeof changes !== 'object' || Array.isArray(changes) || !Object.keys(changes).length) return null
  for (const [id,value] of Object.entries(changes)) {
    const row = known.get(id)
    if (!row) return null
    if (value === '') delete overrides[id]
    else if (!validTranslation(row.source, value, id.startsWith('description:'))) return null
    else overrides[id] = value.trim()
  }
  return overrides
}

export async function publicEntries(entries) {
  const ids = [...new Set(Object.keys(entries).filter(k => /^(name|description):/.test(k)).map(k => k.split(':')[1]))]
  if (!ids.length) return entries
  const active = new Set()
  for (let i=0; i<ids.length; i+=80) {
    const { data, error } = await db.from('products').select('id').eq('is_active',true).in('id',ids.slice(i,i+80))
    if (error) throw error
    for (const row of data) active.add(row.id)
  }
  return Object.fromEntries(Object.entries(entries).filter(([key]) =>
    !/^(name|description):/.test(key) || active.has(key.split(':')[1])))
}
