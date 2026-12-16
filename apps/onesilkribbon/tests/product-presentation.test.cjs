const {test} = require('node:test')
const assert = require('node:assert/strict')
const {supplierSearchTerms,collectPhotos,presentation,promote,updatePhoto} = require('../admin/pages/products/product-presentation.js')
const {buildProductPayload,loadSku} = require('../admin/pages/products/product-editor-helpers.js')
const options = [{value:'04#浅香槟',image:'a.jpg'},{value:'81#肉桂粉',image:''},{value:'26#本白色',image:'b.jpg'}]
const product = {id:'fabric',collection:'silk-fabric',name:'Chazi Yanhong · 30 Momme · 135 cm',slug:'chazi',images:['a.jpg'],
  attribute_config:[{name:'Colour',options}],specifications:[]}
const skus = options.map(({value},i)=>({id:'sku'+i,colour:value,attributes:{Colour:value},stock_qty:99.9,price_gbp:10,colour_hex:'#D4C5B0',images:[],is_active:true}))

test('a cover shared with one option does not hide the second colour or fill a missing shade',()=>{
  const photos = collectPhotos(product,skus)
  assert.deepEqual(photos.map(p=>p.url),['a.jpg','b.jpg'])
  assert.deepEqual(photos[0].refs.map(r=>r.kind),['product','option'])
  const view = presentation(product,[...skus].reverse())
  assert.match(view.title,/Vivid Blossoms/)
  assert.deepEqual(view.previews.map(c=>c.image),['a.jpg',null,'b.jpg'])
  assert.deepEqual(view.issues,['缺少 1 张颜色图','不同颜色共用色值','前台名称不同'])
})

test('replacing a colour and promoting it preserve the other references and stock baseline',()=>{
  let attrs = product.attribute_config, images = product.images
  const rows = skus.map(loadSku)
  const refs = collectPhotos(product,rows)[0].refs
  updatePhoto(refs[1],'new.jpg',{setAttrConfig:fn=>{attrs=fn(attrs)}})
  assert.equal(attrs[0].options[0].image,'new.jpg')
  assert.equal(options[0].image,'a.jpg')
  images = promote(images,'b.jpg')
  const saved = buildProductPayload({product,form:{...product,active:true,description:''},images,attrConfig:attrs,specifications:[],skus:rows,deletedSkuIds:[]})
  assert.deepEqual(saved.product.images,['b.jpg','a.jpg'])
  assert.equal(saved.product.attribute_config[0].options[2].image,'b.jpg')
  assert.deepEqual(saved.skus.map(k=>k.loaded_stock_qty),[99.9,99.9,99.9])
  assert.equal(saved.product.slug,product.slug)
})

test('SKU photos override option photos and can be removed independently',()=>{
  let rows = [{...skus[0],images:['unique.jpg','a.jpg']},...skus.slice(1)]
  const photo = collectPhotos(product,rows).find(p=>p.url==='unique.jpg')
  assert.equal(presentation(product,rows).previews[0].image,'unique.jpg')
  updatePhoto(photo.refs[0],'',{setSkus:fn=>{rows=fn(rows)}})
  assert.equal(presentation(product,rows).previews[0].image,'a.jpg')
  assert.equal(collectPhotos(product,rows)[0].refs.length,3)
})

test('catalogue only options are visible without prices and without sales stock warnings',()=>{
  const view = presentation({...product,specifications:[{key:'Catalogue only',value:'Yes'}]},[])
  assert.equal(view.fabric.catalogueOnly,true)
  assert.equal(view.previews.length,3)
  assert.deepEqual(view.issues,['缺少 1 张颜色图','前台名称不同'])
})

test('ribbon widths sharing one shade do not create false duplicate warnings',()=>{
  const ribbon = {...product,collection:'fine-silk-ribbons',name:'Ribbon'}
  const rows = ['7','12'].map(Width=>({...skus[0],stock_qty:99,attributes:{Colour:options[0].value,Width}}))
  assert.deepEqual(presentation(ribbon,rows).issues,[])
  const view = presentation({...ribbon,images:[]},[{...rows[0],stock_qty:0.5,price_gbp:0},{...rows[1],is_active:false}])
  assert.deepEqual(view.issues,['缺少主图','缺少有效价格','库存异常','缺少可售规格'])
  assert.equal(view.previews.length,0)
})

test('list prices and stock match customer variants without hiding incomplete rows in the editor',()=>{
  const rows = [skus[0], {...skus[1],price_gbp:0}, {...skus[2],is_active:false}]
  const view = presentation(product, rows)
  assert.deepEqual(view.summary,{catalogueOnly:false,sku_count:1,min_price:10,max_price:10,stock_total:99.9})
  assert.ok(view.issues.includes('缺少有效价格'))
  const ribbon = presentation({...product,collection:'fine-silk-ribbons'},[...rows,{...skus[1],price_gbp:4,stock_qty:0}])
  assert.deepEqual(ribbon.previews.map(p=>p.price),[4,10])
  assert.equal(ribbon.summary.sku_count,2)
  assert.equal(rows[0].price_gbp,10)
})

test('fabric catalogue colours and listed price are visible without sales inventory',()=>{
  const specifications = [{key:'Catalogue only',value:'Yes'},{key:'Catalogue price per metre (GBP)',value:'25.50'}]
  const {summary} = presentation({...product,specifications},[])
  assert.deepEqual(summary,{catalogueOnly:true,sku_count:3,min_price:25.5,max_price:25.5,stock_total:0})
})

test('customer titles and partial shade names also find the stored product',()=>{
  assert.deepEqual(supplierSearchTerms('Vivid Blossoms · 30 Momme'),['Chazi Yanhong · 30 momme'])
  assert.deepEqual(supplierSearchTerms('Blossoms'),['Chazi Yanhong'])
  assert.deepEqual(supplierSearchTerms('Classic Red'),['China Red'])
  assert.deepEqual(supplierSearchTerms('Ribbon'),[])
})
