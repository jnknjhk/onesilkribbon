const test = require('node:test')
const assert = require('node:assert/strict')
const { createClient } = require('@supabase/supabase-js')
const fs = require('node:fs')
const path = require('node:path')
const read = name => fs.readFileSync(path.join(__dirname,'../admin/api',name + '.js'),'utf8')
const code = (read('_helpers') + '\n' + read('products')).replace(/^import .*$/gm,'').replace(/^export /gm,'')

function setup({names=false,respond=() => []} = {}) {
  const calls = []
  const db = createClient('https://example.invalid','fixture',{
    auth:{persistSession:false,autoRefreshToken:false},global:{fetch:async url => {
      const {pathname,searchParams} = new URL(url)
      const table = pathname.split('/').at(-1)
      calls.push({table,params:searchParams})
      const data = table === 'settings' ? [{key:'low_stock_threshold',value:'6'}] : respond(table,searchParams)
      return Response.json(data,{headers:{'Content-Range':'*/'+data.length}})
    }},
  })
  const get = new Function('verifyAdmin','supabase','canAccessInternalProductNames','FABRIC_COLLECTION','errorResponse','supplierSearchTerms','storefrontCopy',code+';return GET')(
    async () => ({}),db,async () => names,'silk-fabric',e => {throw e},
    require('../admin/pages/products/product-presentation.js').supplierSearchTerms,
    require('../lib/storefront-copy.js').storefrontCopy)
  return {calls,load:async query => (await get(new Request('https://example.invalid/api/admin/products?'+query))).json()}
}

test('low-stock products and variants use the configured positive interval', async () => {
  const {calls,load} = setup()
  await load('view=list&status=low')
  await load('view=stock&status=low&collection=ribbons&sort=qty&page=2')
  const product = calls.find(c => c.table === 'products').params
  const sku = calls.find(c => c.table === 'product_skus').params
  assert.deepEqual(product.getAll('empty_sku.stock_qty'),['gt.0','lte.6'])
  assert.deepEqual(sku.getAll('stock_qty'),['gt.0','lte.6'])
  assert.equal(sku.get('products.collection'),'eq.ribbons')
  assert.equal(sku.get('offset'),'30')
  assert.match(sku.get('order'),/^stock_qty.asc.*sku_code.asc,id.asc/)
  assert.ok(!sku.get('select').includes('internal_name'))
})
test('legacy dashboard alerts include zero while a sold-out drilldown targets one product',async () => {
  const {calls,load} = setup()
  await load('view=stock&filter=low')
  await load('view=stock&status=out&productId=one')
  const [all,out] = calls.filter(c => c.table === 'product_skus').map(c => c.params)
  assert.equal(all.get('or'),'(stock_qty.is.null,stock_qty.lte.6)')
  assert.equal(out.get('or'),'(stock_qty.is.null,stock_qty.lte.0)')
  assert.equal(out.get('product_id'),'eq.one')
  assert.equal(out.get('products.is_active'),'not.is.false')
  assert.equal(out.get('is_active'),'not.is.false')
})
test('SKU searches span product batches and sort before pagination',async () => {
  const {calls,load} = setup({names:true,respond:(table,params) => {
    if (table === 'products') return params.get('offset') === '0' ? Array.from({length:101},(_,i)=>({id:'p'+i})) : []
    const index = params.get('product_id').includes('p100') ? 100 : 0
    return [{id:'a'+index,sku_code:'Ribbon-'+index,products:{name:'Silk'},stock_qty:105-index},
      {id:'b'+index,sku_code:'Other',products:{name:'Silk'},stock_qty:1}]
  }})
  const data = await load('view=stock&q=Ribbon&sort=qty&pageSize=1')
  assert.equal(data.total,2)
  assert.equal(data.skus[0].sku_code,'Ribbon-100')
  assert.ok(calls.find(c => c.table === 'product_skus').params.get('select').includes('internal_name'))
})

test('stock search matches a customer-facing title at both query and SKU filtering stages', async () => {
  const {calls,load} = setup({respond:(table,params) => table === 'products' ? (params.get('offset')==='0' ? [{id:'p'}] : []) :
    [{id:'a',products:{name:'Chazi Yanhong · 30 Momme'}},{id:'b',products:{name:'Other'}}]})
  const data = await load('view=stock&q=Vivid+Blossoms')
  assert.match(calls.find(c=>c.table==='products').params.get('or'),/Chazi Yanhong/)
  assert.deepEqual(data.skus.map(row=>row.id),['a'])
})

test('unified product list narrows to one product for legacy stock drilldowns', async () => {
  const {calls,load} = setup()
  await load('view=list&status=low&productId=one')
  const product = calls.find(c => c.table === 'products').params
  assert.equal(product.get('id'),'eq.one')
  assert.deepEqual(product.getAll('empty_sku.stock_qty'),['gt.0','lte.6'])
  assert.equal(product.get('is_active'),'not.is.false')
})
