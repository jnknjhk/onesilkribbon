import { supabaseAdmin as db } from '@osr/core/lib/supabase'
import { unstable_cache } from 'next/cache'
import { targets, validTranslation, productTitle } from './languages.js'
import { safeParseJsonObject } from './json-safety.js'
import { STOREFRONT_TRANSLATIONS_CACHE_TAG } from './cache-tags.js'
import { getFaqs } from '../app/faq/faq-data.js'
import { COLLECTIONS } from './collections.js'
import { CHECKOUT_COUNTRIES } from './checkout-countries.js'
import { catalog } from './translation-catalog.js'
import { storefrontCopy } from './storefront-copy.js'

// Live delivery values stay out of translated text; dynamic FAQ answers are
// translated as templates and interpolated at render time.
export const FAQ_ANSWER_TEMPLATES = {
  'Do you offer free shipping?': 'UK shipping is {shipping}. For other destinations, select your delivery country to see rates and free shipping thresholds.',
  'Do you ship internationally?': 'We ship to the destinations available at checkout: {destinations}. This is the complete list of destinations the storefront can currently accept, and we do not currently ship to other countries. International orders may be subject to customs duties, import taxes, or VAT, which are the responsibility of the customer unless otherwise stated at checkout.',
}

export function attachFaqTemplates(faqs, shippingDesc, rules = {}) {
  return faqs.map(group => ({
    ...group,
    items: group.items.map(item => {
      if (!item.dynamic || item.template) return item
      const template = FAQ_ANSWER_TEMPLATES[item.q]
      if (!template) return item
      const values = item.q === 'Do you offer free shipping?'
        ? { shipping: shippingDesc }
        : { destinations: CHECKOUT_COUNTRIES.filter(c => rules[c.code]?.mode !== 'closed').map(c => c.name).join(', ') }
      return { ...item, template, values }
    }),
  }))
}

export const languageKey = lang => 'store_translations_v1_' + lang
async function readDictionary(lang) {
  const index = targets.indexOf(lang)
  if (index < 0) throw new Error('Unsupported locale')
  const { data, error } = await db.from('settings').select('value').eq('key', languageKey(lang)).maybeSingle()
  if (error) throw error
  let doc = { revision: null, overrides: {} }
  if (data) {
    const parsed = safeParseJsonObject(data.value, { key: languageKey(lang), lang })
    if (parsed) {
      const overrides = parsed.overrides && typeof parsed.overrides === 'object' && !Array.isArray(parsed.overrides)
        ? parsed.overrides
        : {}
      const revision = typeof parsed.revision === 'string' || parsed.revision === null ? parsed.revision : null
      doc = { revision, overrides }
    }
  }
  const defaults = Object.fromEntries(catalog.map(([,source,...values]) => [source, values[index]]))
  return { ...doc, defaults, entries: { ...defaults, ...doc.overrides } }
}
export const dictionary = unstable_cache(readDictionary, ['store-translations-dictionary'], {
  revalidate: 60,
  tags: [STOREFRONT_TRANSLATIONS_CACHE_TAG],
})

export async function translationEditor(lang) {
  const { defaults, entries, revision, overrides } = await dictionary(lang)
  const rows = catalog.map(([group,source]) => ({ id:source, group, source, base:defaults[source] }))
  function addSource(group,source) {
    if (source && !rows.some(row => row.id === source)) rows.push({ id:source, group, source, base:'' })
  }
  for (const collection of COLLECTIONS) addSource('系列说明',collection.desc)
  // Dynamic FAQ answers keep their live delivery data in values and expose
  // only the stable placeholder template for translation.
  for (const group of getFaqs('')) {
    for (const item of group.items) {
      addSource('常见问题',item.q)
      const answer = item.dynamic ? (item.template || FAQ_ANSWER_TEMPLATES[item.q]) : item.a
      if (answer) addSource('常见问题',answer)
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

export const publicEntries = unstable_cache(async entries => {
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
}, ['store-translations-public-entries'], {
  revalidate: 60,
  tags: [STOREFRONT_TRANSLATIONS_CACHE_TAG],
})
