// ── SERP 文案生成 ─────────────────────────────────────────────────────────────
// 原来的写法是 product.description.replace(/<[^>]+>/g, '').slice(0, 160)，
// 有三个问题：
//   1. 断在半个单词上——线上实测输出结尾是 "Crafted fr"
//   2. 商品描述第一行是「色号 | 品类名」，和 <title> 完全重复，白占 40 多个字符
//   3. 富文本里的换行原样进了 meta 标签，SERP 摘要里会出现突兀的断行
// 这里改成：按段落拆开 → 跳过与标题重复的首行 → 在句子或词边界收尾。

import { decodeHTMLStrict } from 'entities'
import { FABRIC_COLLECTION, fabricType, fabricTypeFilterIds, fabricUses, fabricWeight, fabricWidth } from './fabric.js'

// 富文本 → 段落数组。块级标签和 <br> 都当换行处理，行内标签当空格，
// 这样 "Material：</span>100% silk" 不会粘成 "Material：100% silk" 之外的东西。
// 最后一步清掉标签替换后残留的「标点前空格」——<strong>x</strong>. 会变成 "x ."
export function toPlainParagraphs(raw) {
  if (!raw) return []
  // Some imported supplier descriptions contain an extra layer of entity escaping.
  const text = String(raw)
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6]|blockquote|tr)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
  return decodeHTMLStrict(decodeHTMLStrict(text))
    .split('\n')
    .map(line => line.replace(/\s+/g, ' ').replace(/\s+([.,;:!?])/g, '$1').trim())
    .filter(Boolean)
}

// 判断某一段是不是标题的回声：短、且大部分词都在商品名里出现过。
// 例如 "Burgundy | Hand-Frayed Silk Satin Ribbon" 对
// "Burgundy Hand-Frayed Mulberry Silk Ribbon" 就是回声，摘进 description 毫无信息量。
function isTitleEcho(line, productName) {
  if (!productName) return false
  const words = line.toLowerCase().match(/[a-z0-9]+/g) || []
  if (words.length === 0 || words.length > 14) return false
  const nameWords = new Set(productName.toLowerCase().match(/[a-z0-9]+/g) || [])
  if (nameWords.size === 0) return false
  const overlap = words.filter(word => nameWords.has(word)).length / words.length
  return overlap >= 0.6
}

const DANGLING_END_WORD = /\s+(?:the|a|an|to|of|for|with|and|or|in|on|at|by|from|that|this|its|our|your|as|into|onto|over|under|than|but)$/i

// 在句子边界收尾；句子本身超长就退回词边界并清理悬空介词/冠词，绝不出现 "against the" 或半个单词。
function truncateAtBoundary(text, max) {
  if (text.length <= max) return text
  const window = text.slice(0, max)
  const lastStop = Math.max(
    window.lastIndexOf('. '),
    window.lastIndexOf('! '),
    window.lastIndexOf('? ')
  )
  if (lastStop >= Math.min(50, max * 0.35)) return window.slice(0, lastStop + 1).trim()
  const budget = Math.max(20, max - 1)
  const cutWindow = text.slice(0, budget)
  const lastSpace = cutWindow.lastIndexOf(' ')
  if (lastSpace <= 0) return cutWindow.trim() + '…'
  let trimmed = cutWindow.slice(0, lastSpace).replace(/[\s,;:.–—-]+$/, '').trim()
  while (DANGLING_END_WORD.test(trimmed) && trimmed.length > 35) {
    trimmed = trimmed.replace(DANGLING_END_WORD, '').replace(/[\s,;:.–—-]+$/, '').trim()
  }
  return trimmed ? trimmed + '…' : cutWindow.trim()
}

export function buildMetaDescription(raw, { fallback = '', max = 155, productName = '' } = {}) {
  const paragraphs = toPlainParagraphs(raw)
  if (paragraphs.length === 0) return fallback

  // 优先拿「散文段落」当摘要开头：够长、带句读、不是标题回声。
  // 商品描述里通常混着 "✦ Craftsmanship"、"Material：..." 这类规格行，
  // 直接拼进去会让摘要读起来像一张参数表，而不是给人看的推荐语。
  const prose = paragraphs.filter(line =>
    line.length >= 60 && /[.!?]/.test(line) && !isTitleEcho(line, productName)
  )
  const usable = paragraphs.filter(line => !isTitleEcho(line, productName))

  const source = (prose.length > 0 ? prose : usable)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim()

  if (!source) return fallback
  return truncateAtBoundary(source, max) || fallback
}


export function fabricProductMetaDescription(product, types = []) {
  if (product.collection !== FABRIC_COLLECTION) return ''
  const existing = toPlainParagraphs(product.description).join(' ')
  if (existing && !/\bBrowse its catalogue colour options\.?$/i.test(existing)) return ''

  const type = fabricType(product, types)
  const spec = [fabricWeight(product), fabricWidth(product)].filter(Boolean).join(', ')
  const details = spec ? type + ' fabric (' + spec + ')' : product.name
  const uses = fabricUses(product).slice(0, 3)
  const usage = uses.length ? ' Consider it for ' + new Intl.ListFormat('en-GB').format(uses.map(use => use.toLowerCase())) + '.' : ''
  const comparison = {
    chiffon: 'Compare colours and see how its sheer finish suits layered pieces.',
    'crepe-satin': 'Compare colours for a smooth finish that catches the light.',
    'snag-resistant-crepe-satin': 'Compare colours for a smooth finish that catches the light.',
    'double-faced-satin': 'Compare colours for a smooth finish that catches the light.',
    'pearl-satin': 'Compare colours for a smooth finish that catches the light.',
    'stretch-satin': 'Compare colours for a smooth finish that catches the light.',
    'silk-wool-satin': 'Compare colours for a smooth finish that catches the light.',
    organza: 'Compare colours for crisp, sheer layers and structured details.',
    'phoenix-peony-jacquard-organza': 'Compare colours for crisp, sheer layers and structured details.',
    habotai: 'Compare colours for fine, smooth layers and linings.',
    'silk-cotton-habotai': 'Compare colours for fine, smooth layers and linings.',
  }[fabricTypeFilterIds(type, types)[0]]
  const summary = usage || (comparison ? ' ' + comparison : ' Compare colours and check the cloth specifications.')
  return details + '.' + summary
}
