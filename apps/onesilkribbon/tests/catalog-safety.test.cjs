const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const source = fs.readFileSync(path.resolve(__dirname, '../admin/api/products.js'), 'utf8')
const stockSource = fs.readFileSync(path.resolve(__dirname, '../admin/lib/stock-quantity.js'), 'utf8')
const parseStockQuantity = new Function(stockSource.replace(/^export /gm, '') + ';return parseStockQuantity')()
const PRODUCT_ID = '00000000-0000-4000-8000-000000000001'

function harness(respond) {
  const calls = []
  const context = vm.createContext({
    Response, URL, Set, Date, Math,
    canAccessInternalProductNames: async () => false,
    verifyAdmin: async () => ({ email: 'admin@example.com' }),
    errorResponse: () => Response.json({ error: 'Operation failed safely' }, { status: 500 }),
    parseStockQuantity,
    supabase: { from(table) {
      const call = { table, operation: 'read', filters: [] }
      calls.push(call)
      const query = {
        select(columns, options) { call.columns = columns; call.options = options; return query },
        eq(key, value) { call.filters.push([key, value]); return query },
        in(key, value) { call.filters.push([key, value]); return query },
        is(key, value) { call.filters.push([key, value]); return query },
        range(from,to) { call.range = [from,to]; return query },
        order() { return query },
        maybeSingle() { return query }, single() { return query },
        then(resolve, reject) { return Promise.resolve(respond(call)).then(resolve, reject) },
      }
      return query
    } },
  })
  vm.runInContext(source.replace(/^import .*$/gm, '').replace(/export async function/g, 'async function'), context)
  return { calls, context }
}

test('a failed SKU read cannot appear as an empty editable product', async () => {
  const { context } = harness(call => call.table === 'products' ? { data: { id: PRODUCT_ID } } : { data: null, error: true })
  assert.equal((await context.GET(new Request(`https://example.com/api/admin/products?id=${PRODUCT_ID}`))).status, 500)
})

test('editing retrieves every SKU even with a smaller server-side page limit', async () => {
  const {context} = harness(call => call.table === 'products' ? {data:{id:PRODUCT_ID}} :
    {data:[{id:'sku-' + call.range[0]}],count:3})
  const response = await context.GET(new Request(`https://example.com/api/admin/products?id=${PRODUCT_ID}`))
  assert.equal(response.status,200)
  assert.deepEqual((await response.json()).skus.map(row => row.id),['sku-0','sku-1','sku-2'])
})

test('changing SKU counts while paging block edits instead of returning partial rows', async () => {
  const {context} = harness(call => call.table === 'products' ? {data:{id:PRODUCT_ID}} :
    {data:[{id:'sku-' + call.range[0]}],count:call.range[0] ? 2 : 3})
  const response = await context.GET(new Request(`https://example.com/api/admin/products?id=${PRODUCT_ID}`))
  assert.equal(response.status,500)
})

test('attention view filters the complete result before paging without leaking option details',async()=>{
  const products = Array.from({length:55},(_,i)=>({id:'p'+i,name:'Product',collection:'other',images:i===2||i===54?[]:['cover'],attribute_config:[],specifications:[]}))
  const {context} = harness(call=>{
    if(call.table==='products')return {data:products.slice(call.range[0],call.range[1]+1)}
    const ids=call.filters[0][1]
    return {data:ids.map(id=>({id,product_id:id,price_gbp:1,stock_qty:0})),count:ids.length}
  })
  Object.assign(context,require('../admin/api/_helpers.js'),require('../admin/pages/products/product-presentation.js'),{FABRIC_COLLECTION:'silk-fabric'})
  const res=await context.GET(new Request('https://example.com/api/admin/products?status=attention&pageSize=1&page=2'))
  const result=await res.json()
  assert.equal(result.total,2)
  assert.equal(result.products[0].id,'p54')
  assert.equal(result.products[0].attribute_config,undefined)
})
