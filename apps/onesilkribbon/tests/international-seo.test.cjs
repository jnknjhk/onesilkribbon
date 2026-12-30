const { test } = require('node:test')
const assert = require('node:assert/strict')
const { targets } = require('../lib/languages.js')
const { catalog } = require('../lib/translation-catalog.js')
const { COLLECTION_META } = require('../lib/collections.js')
const { RIBBON_HOUSES } = require('../lib/storefront-nav.js')
const { fabricTypePages } = require('../lib/fabric-seo.js')
const { origin, indexedPaths, alternateLinks, localPath, languageTag,
  homeTitle, homeDescription, hubDescription, ribbonGuides,
  aboutTitle, aboutDescription, collectionsTitle, collectionsDescription, faqTitle, faqDescription,
  FABRIC_COLLECTION_PATH, FABRIC_TYPE_PATHS } = require('../lib/locale-paths.js')

test('every supported landing page has a self canonical, reciprocal language links and English fallback', () => {
  assert.equal(indexedPaths.length,19)
  assert.ok(indexedPaths.includes('/about'))
  assert.ok(indexedPaths.includes('/collections'))
  assert.ok(indexedPaths.includes('/faq'))
  assert.ok(indexedPaths.includes('/collections/studio-tools'))
  assert.ok(indexedPaths.includes('/collections/handcrafted-adornments'))
  assert.equal(FABRIC_COLLECTION_PATH,'/collections/silk-fabric')
  assert.deepEqual(FABRIC_TYPE_PATHS,fabricTypePages.map(page => page.path))
  assert.ok(FABRIC_TYPE_PATHS.includes('/collections/silk-fabric/types/silk-twill'))
  assert.ok(FABRIC_TYPE_PATHS.includes('/collections/silk-fabric/types/crepe-satin'))
  assert.ok(FABRIC_TYPE_PATHS.includes('/collections/silk-fabric/types/stretch-satin'))
  for (const path of indexedPaths) {
    const group = alternateLinks(path).languages
    assert.equal(group['x-default'],group.en)
    assert.equal(new Set(Object.values(group)).size,7)
    for (const code of ['en',...targets]) {
      const { canonical, languages } = alternateLinks(path,code)
      assert.deepEqual(languages,group)
      assert.equal(origin + canonical,group[languageTag(code)])
      if (code !== 'en') assert.equal(canonical,'/' + code + (path === '/' ? '' : path))
    }
  }
  for (const path of ['/admin','/checkout','/collections/fine-silk-ribbons/black','/collections/silk-fabric/types/unknown']) {
    assert.equal(localPath(path,'fr'),path)
    assert.deepEqual(alternateLinks(path),{canonical:path})
  }
})

test('localized title, summary and advice are available for every indexed collection', () => {
  const keys = new Set(catalog.map(row => row[1]))
  const sources = [
    homeTitle, homeDescription, hubDescription, 'Mulberry Silk Ribbons',
    aboutTitle, aboutDescription, collectionsTitle, collectionsDescription, faqTitle, faqDescription,
  ]
  for (const house of RIBBON_HOUSES) {
    const { name,seoTitle,desc } = COLLECTION_META[house.slug]
    sources.push(name,seoTitle,desc,house.note,house.blurb,ribbonGuides[house.slug])
  }
  for (const slug of ['studio-tools', 'handcrafted-adornments']) {
    const { name, seoTitle, desc, guideTitle, guidance } = COLLECTION_META[slug]
    sources.push(name, seoTitle, desc, guideTitle, ...guidance)
  }
  const fabric = COLLECTION_META['silk-fabric']
  sources.push(fabric.name,fabric.seoTitle,fabric.desc,fabric.guideTitle,...fabric.guidance)
  for (const page of fabricTypePages) sources.push(page.title,page.description,...page.guidance)
  sources.push('Choosing your cloth','Compare all fabrics','Browse other silk fabric types','per metre','Silk care guide','Help choosing ribbon')
  for (const source of sources) assert.ok(keys.has(source),source)
  for (const [category, source, ...values] of catalog) {
    if (category !== '国际搜索与选购指南' || !source.startsWith('Shop ')) continue
    for (const value of values) {
      assert.ok(value.length <= 155, `Localized description too long (${value.length}): ${value}`)
    }
  }
})
