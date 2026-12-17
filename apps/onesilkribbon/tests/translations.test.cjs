const { test } = require('node:test')
const assert = require('node:assert/strict')
const { loadPaymentModule } = require('./helpers/load-payment-module.cjs')
const languages = require('../lib/languages.js')
const { catalog } = require('../lib/translation-catalog.js')
const { targets, translate, detectLanguage, validTranslation, productTitle } = languages
const { storefrontCopy } = require('../lib/storefront-copy.js')
const { COLLECTIONS } = require('../lib/collections.js')
const { CHECKOUT_COUNTRIES } = require('../lib/checkout-countries.js')
const getFaqs = loadPaymentModule('app/faq/faq-data.js',{ CHECKOUT_COUNTRIES },'getFaqs')

test('all default locales have distinct source keys and preserve amounts and placeholders', () => {
  assert.equal(new Set(catalog.map(row => row[1])).size,catalog.length)
  for (const [,source,...values] of catalog) {
    assert.equal(values.length,targets.length)
    for (const value of values) assert.ok(validTranslation(source,value),source)
  }
  assert.equal(detectLanguage('en',['zh-CN']),'en')
  assert.equal(detectLanguage(null,['ko','de-AT']),'de')
  assert.equal(detectLanguage('xx',['pt-BR']),'en')
  assert.equal(translate({},'Only English'),'Only English')
  assert.equal(translate({Price:'共 {amount}'},'Price',{amount:'£9'}),'共 £9')
  assert.equal(validTranslation('Pay {amount}','支付'),false)
  assert.equal(validTranslation('Text','<script>'),false)
  assert.equal(productTitle({'name:1':'自定义'},1,'Black Ultra-Fine Mulberry Silk Ribbon'),'自定义')
})

test('admin publish, concurrent edits, language isolation, hidden products and restoring defaults',async () => {
  const store = new Map()
  let active = true
  const db = { from:table => ({
    select(){return this}, eq(column,value){if(column==='key')this.key=value;return this},
    maybeSingle(){return {data:store.get(this.key)}},
    order(){return this},range(){return {data:[{id:'1',name:'Ribbon',description:'English text'}]}},
    in(){return {data:active?[{id:'1'}]:[]}},
    insert(row){store.set(row.key,row);return {}},
    update(row){this.row=row;return this},
    like(field,pattern){assert.ok(store.get(this.key).value.startsWith(pattern.slice(0,-1)));store.set(this.key,this.row);this.data=[{key:this.key}];return this},
  }) }
  const server = loadPaymentModule('lib/translations-server.js',{
    ...languages, catalog, storefrontCopy, db, COLLECTIONS, getFaqs,
    unstable_cache: fn => fn,
    safeParseJsonObject: require('../lib/json-safety.js').safeParseJsonObject,
    STOREFRONT_TRANSLATIONS_CACHE_TAG: 'storefront-translations',
  }, '({ dictionary, translationEditor, languageKey, applyChanges, publicEntries })')
  const invalidated = []
  const bindings = { ...server, targets, db, randomUUID:require('node:crypto').randomUUID, recordAdminAction:async()=>{},verifyAdmin:async()=>null,
    revalidateTag: (...args) => invalidated.push(args), STOREFRONT_TRANSLATIONS_CACHE_TAG: 'storefront-translations' }
  const routes = () => loadPaymentModule('app/api/admin/translations/route.js',bindings,'({ GET, POST })')
  assert.equal((await routes().GET()).status,401)
  assert.equal((await routes().POST()).status,401)
  bindings.verifyAdmin=async()=>({id:1})
  const post = (changes,revision=null,lang='fr')=>routes().POST({json:async()=>({changes,lang,revision})})
  assert.equal((await post({Shop:'test'},null,'en')).status,400)
  assert.equal((await post({shipping_rate:'0'})).status,400)
  assert.equal((await post({Shop:'<img>'})).status,400)
  const result=await post({Shop:'Acheter','description:1':'Texte'})
  assert.equal(result.status,200)
  assert.deepEqual(invalidated, [['storefront-translations', { expire: 0 }]])
  const { revision }=await result.json()
  assert.equal((await post({Shop:'Test'})).status,409)
  const {entries}=await server.dictionary('fr')
  assert.equal(entries.Shop,'Acheter')
  assert.equal((await server.publicEntries(entries))['description:1'],'Texte')
  active=false
  assert.equal((await server.publicEntries(entries))['description:1'],undefined)
  assert.equal((await server.dictionary('zh')).entries.Shop,'选购')
  assert.equal((await post({Shop:''},revision)).status,200)
  assert.equal((await server.dictionary('fr')).entries.Shop,'Boutique')
})
