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
      const raw = table === 'settings' ? [{key:'low_stock_threshold',value:'6'}] : respond(table,searchParams)
      const result = Array.isArray(raw) ? {data:raw,total:raw.length} : raw
      const data = result?.data ?? []
      const total = result?.total ?? data.length
      return Response.json(data,{headers:{'Content-Range':'*/'+total}})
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
  const productCalls = calls.filter(c => c.table === 'products').map(c => c.params)
  const product = productCalls.find(params => params.get('collection') === 'neq.silk-fabric')
  const fabricProduct = productCalls.find(params => params.get('collection') === 'eq.silk-fabric')
  assert.ok(product && fabricProduct)
  assert.deepEqual(product.getAll('empty_sku.stock_qty'),['gt.0','lte.6'])
  assert.deepEqual(fabricProduct.getAll('empty_sku.stock_qty'),['gte.1','lte.6'])
  for (const params of [product, fabricProduct]) {
    assert.match(params.get('select'), /empty_sku:product_skus!inner\(id\)/)
    assert.equal(params.get('is_active'), 'not.is.false')
    assert.equal(params.get('empty_sku.is_active'), 'not.is.false')
    assert.equal(params.get('empty_sku.price_gbp'), 'gt.0')
    assert.ok(!(params.get('or') || '').includes('collection'))
  }
  const sku = calls.find(c => c.table === 'product_skus').params
  assert.deepEqual(sku.getAll('stock_qty'),['gt.0','lte.6'])
  assert.equal(sku.get('products.collection'),'eq.ribbons')
  assert.equal(sku.get('offset'),'0')
  assert.equal(sku.get('order'),'id.asc')
  assert.ok(!sku.get('select').includes('internal_name'))
})
test('legacy dashboard alerts include zero while a sold-out drilldown targets one product',async () => {
  const productId = '11111111-1111-4111-8111-111111111111'
  const {calls,load} = setup()
  await load('view=stock&filter=low')
  await load('view=stock&status=out&productId=' + productId)
  const skuCalls = calls.filter(c => c.table === 'product_skus').map(c => c.params)
  const warning = skuCalls.find(params => params.get('or') === '(stock_qty.is.null,stock_qty.lte.6)')
  assert.ok(warning, 'warning filter stays a single base-column OR query')
  const out = skuCalls.filter(params => params !== warning)
  assert.equal(out.length, 2)
  const fabric = out.find(params => params.get('products.collection') === 'eq.silk-fabric')
  const other = out.find(params => params.get('products.collection') === 'neq.silk-fabric')
  assert.equal(fabric.get('or'),'(stock_qty.is.null,stock_qty.lt.1)')
  assert.equal(other.get('or'),'(stock_qty.is.null,stock_qty.lte.0)')
  for (const params of out) {
    assert.equal(params.get('product_id'),'eq.' + productId)
    assert.equal(params.get('products.is_active'),'not.is.false')
    assert.equal(params.get('is_active'),'not.is.false')
    assert.ok(!(params.get('or') || '').includes('products.collection'))
  }
})
test('SKU searches span product batches and sort before pagination',async () => {
  const {calls,load} = setup({names:true,respond:(table,params) => {
    if (table === 'products') {
      const inIds = params.get('id')
      if (inIds?.startsWith('in.(')) {
        const ids = inIds.slice(4,-1).split(',')
        return {data: ids.map(id => ({id})), count: ids.length}
      }
      return params.get('offset') === '0' ? {data:Array.from({length:101},(_,i)=>({id:'p'+i})),count:101} : {data:[],count:0}
    }
    if (params.has('or')) return {data:[],count:0}
    const productFilter = params.get('product_id') || ''
    if (!productFilter.startsWith('in.(')) return {data:[],count:0}
    const ids = productFilter.slice(4,-1).split(',')
    const index = ids.includes('p100') ? 100 : 0
    return {data:[
      {id:'a'+index,product_id:'p'+index,sku_code:'Ribbon-'+index,products:{name:'Silk'},stock_qty:105-index},
      {id:'b'+index,product_id:'p'+index,sku_code:'Other',products:{name:'Silk'},stock_qty:1},
    ],count:2}
  }})
  const data = await load('view=stock&q=Ribbon&sort=qty&pageSize=1')
  assert.equal(data.total,2)
  assert.equal(data.skus[0].sku_code,'Ribbon-100')
  assert.ok(calls.find(c => c.table === 'product_skus' && c.params.get('select').includes('products!inner')).params.get('select').includes('internal_name'))
})

test('stock search matches a customer-facing title at both query and SKU filtering stages', async () => {
  const {calls,load} = setup({respond:(table,params) => {
    if (table === 'products') return [{id:'p'}]
    if (params.has('or')) return []
    return [
      {id:'a',product_id:'p',products:{name:'Chazi Yanhong · 30 Momme'}},
      {id:'b',product_id:'p',products:{name:'Other'}},
    ]
  }})
  const data = await load('view=stock&q=Vivid+Blossoms')
  assert.match(calls.find(c=>c.table==='products').params.get('or'),/Chazi Yanhong/)
  assert.deepEqual(data.skus.map(row=>row.id),['a'])
})

test('unified product list narrows to one product for legacy stock drilldowns', async () => {
  const productId = '11111111-1111-4111-8111-111111111111'
  const {calls,load} = setup()
  await load('view=list&status=low&productId=' + productId)
  const productCalls = calls.filter(c => c.table === 'products').map(c => c.params)
  const fabric = productCalls.find(params => params.get('collection') === 'eq.silk-fabric')
  const other = productCalls.find(params => params.get('collection') === 'neq.silk-fabric')
  assert.ok(fabric && other)
  for (const product of [fabric, other]) {
    assert.equal(product.get('id'),'eq.' + productId)
    assert.equal(product.get('is_active'),'not.is.false')
  }
  assert.deepEqual(fabric.getAll('empty_sku.stock_qty'),['gte.1','lte.6'])
  assert.deepEqual(other.getAll('empty_sku.stock_qty'),['gt.0','lte.6'])
})

test('product search uses valid base-table OR trees across products, SKUs and internal aliases', async () => {
  const {calls,load} = setup({names:true})
  await load('view=list&q=Silk')
  const product = calls.find(c => c.table === 'products').params
  const productOr = product.get('or')
  assert.ok(productOr.includes('name.ilike.%Silk%'))
  assert.ok(productOr.includes('slug.ilike.%Silk%'))
  assert.ok(productOr.includes('search_text.ilike.%Silk%'))
  assert.ok(!productOr.includes('sku_match.') && !productOr.includes('colour_match.') && !productOr.includes('alias_match.'))
  const sku = calls.find(c => c.table === 'product_skus').params
  const skuOr = sku.get('or')
  assert.ok(skuOr.includes('sku_code.ilike.%Silk%'))
  assert.ok(skuOr.includes('colour_search.ilike.%Silk%'))
  assert.ok(skuOr.includes('search_text.ilike.%Silk%'))
  const alias = calls.find(c => c.table === 'product_internal_names').params
  assert.ok(alias.get('or').includes('internal_name.ilike.%Silk%'))
})

test('product counts use the inner SKU join and trust the exact count header', async () => {
  const {calls,load} = setup({respond:(table,params) => {
    if (table !== 'products') return {data:[],total:0}
    const select = params.get('select') || ''
    if (select.includes('empty_sku:product_skus!inner')) {
      const fabric = params.get('collection') === 'eq.silk-fabric'
      const out = params.has('empty_sku.or')
      if (out) return {data:[],total:fabric ? 1 : 0}
      return {data:[],total:fabric ? 1 : 3}
    }
    if (params.get('is_active') === 'eq.true') return {data:[],total:5}
    if (params.get('is_active') === 'eq.false') return {data:[],total:2}
    return {data:[],total:7}
  }})
  const data = await load('view=counts')
  assert.deepEqual(data,{all:7,active:5,inactive:2,out:1,low:4})
  const productCalls = calls.filter(c => c.table === 'products')
  const skuJoins = productCalls.filter(c => (c.params.get('select') || '').includes('product_skus'))
  assert.equal(skuJoins.length,4)
  const outCalls = skuJoins.filter(call => call.params.has('empty_sku.or'))
  const lowCalls = skuJoins.filter(call => !call.params.has('empty_sku.or'))
  assert.equal(outCalls.length,2)
  assert.equal(lowCalls.length,2)
  const outFabric = outCalls.find(call => call.params.get('collection') === 'eq.silk-fabric')
  const outOther = outCalls.find(call => call.params.get('collection') === 'neq.silk-fabric')
  const lowFabric = lowCalls.find(call => call.params.get('collection') === 'eq.silk-fabric')
  const lowOther = lowCalls.find(call => call.params.get('collection') === 'neq.silk-fabric')
  assert.ok(outFabric && outOther && lowFabric && lowOther)
  assert.match(outFabric.params.get('empty_sku.or'), /stock_qty\.lt\.1/)
  assert.match(outOther.params.get('empty_sku.or'), /stock_qty\.lte\.0/)
  assert.deepEqual(lowFabric.params.getAll('empty_sku.stock_qty'),['gte.1','lte.6'])
  assert.deepEqual(lowOther.params.getAll('empty_sku.stock_qty'),['gt.0','lte.6'])
  for (const call of skuJoins) {
    assert.match(call.params.get('select'), /empty_sku:product_skus!inner\(id\)/)
    assert.equal(call.params.get('is_active'),'not.is.false')
    assert.equal(call.params.get('empty_sku.is_active'),'not.is.false')
    assert.equal(call.params.get('empty_sku.price_gbp'),'gt.0')
    assert.ok(!(call.params.get('or') || '').includes('collection'))
    assert.ok(!(call.params.get('empty_sku.or') || '').includes('collection'))
  }
  assert.ok(productCalls.some(c => !c.params.get('select').includes('product_skus') && !c.params.has('is_active')))
})

test('SKU reads span all pages when Content-Range total exceeds one response', async () => {
  const skus = Array.from({length:1001},(_,i)=>({
    id:'sku-'+String(i).padStart(4,'0'), product_id:'p1', sku_code:'Silk-'+i, colour:'Ivory',
    colour_hex:'#fff', attributes:{}, stock_qty:5, price_gbp:10, is_active:true,
    products:{name:'Silk',slug:'silk',is_active:true,collection:'fine-silk-ribbons'},
  }))
  const {calls,load} = setup({respond:(table,params) => {
    if (table === 'products') {
      if (params.get('id')?.startsWith('in.(')) return {data:[{id:'p1'}],total:1}
      return params.get('offset') === '0' ? {data:[{id:'p1'}],total:1} : {data:[],total:1}
    }
    if (table === 'product_skus') {
      if (params.has('or')) return {data:skus.slice(0,1000).map(({id,product_id})=>({id,product_id})),total:skus.length}
      const offset = Number(params.get('offset') || 0)
      return {data:skus.slice(offset,offset + 1000),total:skus.length}
    }
    return {data:[],total:0}
  }})
  const data = await load('view=stock&q=Silk&pageSize=2&page=1')
  assert.equal(data.total,1001)
  assert.equal(data.skus.length,2)
  assert.equal(data.totalPages,501)
  const skuOffsets = calls.filter(c => c.table === 'product_skus' && c.params.get('select').includes('products!inner'))
    .map(c => c.params.get('offset'))
  assert.deepEqual(skuOffsets,['0','1000'])
})

test('SKU pagination fails closed if the total changes between pages', async () => {
  const skus = Array.from({length:1000},(_,i)=>({
    id:'sku-'+String(i).padStart(4,'0'), product_id:'p1', sku_code:'Silk-'+i, colour:'Ivory',
    colour_hex:'#fff', attributes:{}, stock_qty:5, price_gbp:10, is_active:true,
    products:{name:'Silk',slug:'silk',is_active:true,collection:'fine-silk-ribbons'},
  }))
  const {load} = setup({respond:(table,params) => {
    if (table === 'products') {
      if (params.get('id')?.startsWith('in.(')) return {data:[{id:'p1'}],total:1}
      return params.get('offset') === '0' ? {data:[{id:'p1'}],total:1} : {data:[],total:1}
    }
    if (table === 'product_skus') {
      if (params.has('or')) {
        const offset = Number(params.get('offset') || 0)
        if (offset === 0) return {data:skus.map(({id,product_id})=>({id,product_id})),total:1001}
        return {data:[{id:'sku-new',product_id:'p1'}],total:1002}
      }
      const offset = Number(params.get('offset') || 0)
      if (offset === 0) return {data:skus,total:1001}
      return {data:[{...skus[0],id:'sku-new',sku_code:'Silk-new'}],total:1002}
    }
    return {data:[],total:0}
  }})
  await assert.rejects(load('view=stock&q=Silk'), /Incomplete SKU read/)
})
