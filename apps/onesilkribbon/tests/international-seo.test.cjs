const { test } = require('node:test')
const assert = require('node:assert/strict')
const { targets } = require('../lib/languages.js')
const { catalog } = require('../lib/translation-catalog.js')
const { COLLECTION_META } = require('../lib/collections.js')
const { RIBBON_HOUSES } = require('../lib/storefront-nav.js')
const { origin, indexedPaths, alternateLinks, localPath, languageTag,
  homeTitle, homeDescription, hubDescription, ribbonGuides } = require('../lib/locale-paths.js')

test('every supported landing page has a self canonical, reciprocal language links and English fallback', () => {
  assert.equal(indexedPaths.length,5)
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
  for (const path of ['/admin','/checkout','/collections/silk-fabric','/collections/fine-silk-ribbons/black']) {
    assert.equal(localPath(path,'fr'),path)
    assert.deepEqual(alternateLinks(path),{canonical:path})
  }
})

test('localized title, summary and advice are available for every indexed collection', () => {
  const keys = new Set(catalog.map(row => row[1]))
  const sources = [homeTitle,homeDescription,hubDescription,'Mulberry Silk Ribbons']
  for (const house of RIBBON_HOUSES) {
    const { name,seoTitle,desc } = COLLECTION_META[house.slug]
    sources.push(name,seoTitle,desc,house.note,house.blurb,ribbonGuides[house.slug])
  }
  for (const source of sources) assert.ok(keys.has(source),source)
})
