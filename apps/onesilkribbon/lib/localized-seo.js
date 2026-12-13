import { cache } from 'react'
import { notFound } from 'next/navigation'
import { targets, translate } from './languages.js'
import { dictionary, publicEntries } from './translations-server.js'
import { alternateLinks, languageTag, localPath, indexedPaths } from './locale-paths.js'
import { pageMetadata } from './page-metadata.js'

export const localizedPage = cache(async (lang, path) => {
  if (!targets.includes(lang) || !indexedPaths.includes(path)) notFound()
  const { entries } = await dictionary(lang)
  // This route renders cards only. Keep full product descriptions out of the page payload.
  const words = await publicEntries(Object.fromEntries(Object.entries(entries).filter(([key]) => !key.startsWith('description:'))))
  return { words, t:source => translate(words,source), path:localPath(path,lang), tag:languageTag(lang) }
})

export async function localizedMetadata(lang,path,title,description,image) {
  const page = await localizedPage(lang,path)
  const meta = pageMetadata({ title:page.t(title),description:page.t(description),path:page.path,
    image:image ? {url:image,alt:page.t(title)} : undefined })
  meta.alternates = alternateLinks(path,lang)
  meta.openGraph.locale = { zh:'zh_CN',de:'de_DE',fr:'fr_FR',es:'es_ES',it:'it_IT',ja:'ja_JP' }[lang]
  return meta
}
