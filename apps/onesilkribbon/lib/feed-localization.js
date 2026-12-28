import { targets, translate, productTitle } from './languages.js'

export const FEED_LANGUAGE_BY_COUNTRY = {
  GB: 'en', US: 'en', CA: 'en', AU: 'en', IE: 'en', SG: 'en', AE: 'en',
  DE: 'de', AT: 'de', CH: 'de',
  FR: 'fr', BE: 'fr',
  IT: 'it',
  ES: 'es',
  JP: 'ja',
  CN: 'zh', HK: 'zh',
}

export function feedLanguageForCountry(countryCode, requestedLang = '') {
  const explicit = String(requestedLang || '').trim().toLowerCase()
  if (explicit === 'en' || targets.includes(explicit)) return explicit
  const country = String(countryCode || '').trim().toUpperCase()
  return FEED_LANGUAGE_BY_COUNTRY[country] || 'en'
}

export function localizeFeedColour(entries, colour) {
  const raw = String(colour || '').trim()
  if (!raw || !entries || !Object.keys(entries).length) return raw
  const shadeMatch = raw.match(/^(.*?)\s*\((Shade|Option)\s+(\d+)\)$/i)
  if (shadeMatch) {
    const [, base, kind, num] = shadeMatch
    const translatedBase = translate(entries, base.trim())
    const suffix = kind.toLowerCase() === 'shade' ? `#${num}` : `(${num})`
    return `${translatedBase} ${suffix}`.trim()
  }
  return translate(entries, raw)
}

export function localizeFeedSize(entries, size) {
  const raw = String(size || '').trim()
  if (!raw || !entries || !Object.keys(entries).length) return raw
  const mommeUnit = entries.Momme || 'Momme'
  if (mommeUnit === 'Momme') return raw
  return raw.replace(/\bMomme\b/g, mommeUnit)
}

export function localizeFeedProductType(entries, productType) {
  const raw = String(productType || '').trim()
  if (!raw || !entries || !Object.keys(entries).length) return raw
  return raw
    .split('>')
    .map(segment => translate(entries, segment.trim()))
    .join(' > ')
}

const DESCRIPTION_TEMPLATES = {
  de: {
    'fine-silk-ribbons': ({ title, spec }) =>
      `${title}${spec} – 100 % feine Maulbeerseide auf 10-m-Spule. Ideal für Seidenbandstickerei, feine Handarbeiten, Brautaccessoires und edle Geschenkverpackungen. Versand aus unserem Atelier mit Sendungsverfolgung (7–15 Werktage) und 14 Tagen Rückgaberecht.`,
    'hand-frayed-silk-ribbons': ({ title, spec }) =>
      `${title}${spec} – von Hand gerissenes Band aus 100 % Maulbeerseide auf einer Vintage-Holzspule mit zarten Fransenrändern. Perfekt für Brautsträuße, Hochzeitspapeterie, Floristik und Geschenkverpackungen. Versand mit Sendungsverfolgung (7–15 Werktage) und 14 Tagen Rückgaberecht.`,
    'vintage-inspired-ribbons': ({ title, spec }) =>
      `${title}${spec} – 10 mm handgeknittertes Vintage-Seidenband aus 100 % Maulbeerseide (ca. 5 Yards) auf einer Holzspule. Ideal für Hochzeitspapeterie, Floristik und handgemachte Geschenke. Versand mit Sendungsverfolgung (7–15 Werktage) und 14 Tagen Rückgaberecht.`,
    'silk-fabric': ({ title, spec }) =>
      `${title}${spec} – 100 % Maulbeerseide als Meterware, individuell nach Bestellung in 0,1-m-Schritten am Stück geschnitten (ab 1 m). Ideal für Kleider, Blusen, Brautmode, Schals und feine Handarbeiten. Versand mit Sendungsverfolgung (7–15 Werktage). Individuelle Zuschnitte sind vom Umtausch bei Meinungsänderung ausgeschlossen.`,
    'studio-tools': ({ title, spec }) =>
      `${title}${spec} – sorgfältig gearbeitetes Atelier-Werkzeug von One Silk Ribbon für Seidenbänder, Handstickerei und kreative Textilarbeiten. Versand mit Sendungsverfolgung (7–15 Werktage) und 14 Tagen Rückgaberecht.`,
    'handcrafted-adornments': ({ title, spec }) =>
      `${title}${spec} – handgefertigtes Accessoire aus 100 % Maulbeerseide von One Silk Ribbon. Sorgfältig verpackt mit Versand mit Sendungsverfolgung (7–15 Werktage) und 14 Tagen Rückgaberecht.`,
  },
  fr: {
    'fine-silk-ribbons': ({ title, spec }) =>
      `${title}${spec} – 100 % soie de mûrier fine sur bobine de 10 m. Idéal pour la broderie au ruban de soie, les travaux d’aiguille délicats et les créations textiles. Expédition suivie depuis notre atelier (7 à 15 jours ouvrés) et retours sous 14 jours.`,
    'hand-frayed-silk-ribbons': ({ title, spec }) =>
      `${title}${spec} – ruban en 100 % soie de mûrier effiloché à la main sur bobine en bois vintage. Idéal pour les bouquets de mariée, la papeterie de mariage, l’art floral et les emballages cadeaux raffinés. Livraison suivie (7 à 15 jours ouvrés) et retours sous 14 jours.`,
    'vintage-inspired-ribbons': ({ title, spec }) =>
      `${title}${spec} – ruban de soie froissé vintage 10 mm en 100 % soie de mûrier (env. 5 yards) sur bobine en bois. Parfait pour la papeterie, les bouquets et les coffrets cadeaux. Livraison suivie (7 à 15 jours ouvrés) et retours sous 14 jours.`,
    'silk-fabric': ({ title, spec }) =>
      `${title}${spec} – tissu 100 % soie de mûrier vendu au mètre, coupé à la commande par paliers de 0,1 m d’un seul tenant (minimum 1 m). Idéal pour robes, blouses, tenues de mariée et foulards. Livraison suivie (7 à 15 jours ouvrés). Tissu coupé sur mesure, non repris en cas de changement d’avis.`,
    'studio-tools': ({ title, spec }) =>
      `${title}${spec} – outil d’atelier soigneusement façonné par One Silk Ribbon pour vos rubans de soie et projets de broderie. Livraison suivie (7 à 15 jours ouvrés) et retours sous 14 jours.`,
    'handcrafted-adornments': ({ title, spec }) =>
      `${title}${spec} – accessoire artisanal en 100 % soie de mûrier réalisé par One Silk Ribbon. Expédition soignée avec suivi (7 à 15 jours ouvrés) et retours sous 14 jours.`,
  },
  it: {
    'fine-silk-ribbons': ({ title, spec }) =>
      `${title}${spec} – 100% seta di gelso fine su rocchetto da 10 m. Ideale per ricamo con nastro di seta, cucito creativo e dettagli sartoriali. Spedizione tracciata dal nostro atelier (7–15 giorni lavorativi) e reso entro 14 giorni.`,
    'hand-frayed-silk-ribbons': ({ title, spec }) =>
      `${title}${spec} – nastro in 100% seta di gelso sfilacciato a mano su rocchetto in legno vintage. Perfetto per bouquet da sposa, partecipazioni di matrimonio, composizioni floreali e confezioni regalo. Spedizione tracciata (7–15 giorni lavorativi) e reso entro 14 giorni.`,
    'vintage-inspired-ribbons': ({ title, spec }) =>
      `${title}${spec} – nastro in 100% seta di gelso stropicciato vintage da 10 mm (circa 5 iarde) su rocchetto in legno. Ideale per matrimonio, carta artigianale e regali. Spedizione tracciata (7–15 giorni lavorativi) e reso entro 14 giorni.`,
    'silk-fabric': ({ title, spec }) =>
      `${title}${spec} – tessuto 100% seta di gelso al metro, tagliato su ordinazione con incrementi di 0,1 m in un unico taglio continuo (minimo 1 m). Ideale per abiti, bluse, moda sposa e foulard. Spedizione tracciata (7–15 giorni lavorativi). Tessuto tagliato su misura, non restituibile per ripensamento.`,
    'studio-tools': ({ title, spec }) =>
      `${title}${spec} – strumento da atelier realizzato con cura da One Silk Ribbon per nastri di seta e ricamo a mano. Spedizione tracciata (7–15 giorni lavorativi) e reso entro 14 giorni.`,
    'handcrafted-adornments': ({ title, spec }) =>
      `${title}${spec} – accessorio artigianale in 100% seta di gelso firmato One Silk Ribbon. Spedizione tracciata (7–15 giorni lavorativi) e reso entro 14 giorni.`,
  },
  es: {
    'fine-silk-ribbons': ({ title, spec }) =>
      `${title}${spec} – 100 % seda de morera fina en carrete de 10 m. Ideal para bordado con cinta de seda, labores delicadas y confección artesanal. Envío con seguimiento desde nuestro taller (7–15 días laborables) y devoluciones en 14 días.`,
    'hand-frayed-silk-ribbons': ({ title, spec }) =>
      `${title}${spec} – cinta de 100 % seda de morera rasgada a mano con bordes deshilachados en carrete de madera vintage. Perfecta para ramos de novia, papelería de boda, floristería y envoltorios de regalo. Envío con seguimiento (7–15 días laborables) y devoluciones en 14 días.`,
    'vintage-inspired-ribbons': ({ title, spec }) =>
      `${title}${spec} – cinta de seda arrugada vintage de 10 mm en 100 % seda de morera (aprox. 5 yardas) en carrete de madera. Ideal para invitaciones, flores y regalos artesanales. Envío con seguimiento (7–15 días laborables) y devoluciones en 14 días.`,
    'silk-fabric': ({ title, spec }) =>
      `${title}${spec} – tela 100 % seda de morera por metros, cortada bajo pedido en incrementos de 0,1 m en una sola pieza continua (mínimo 1 m). Ideal para vestidos, blusas, moda nupcial y pañuelos. Envío con seguimiento (7–15 días laborables). Al cortarse a medida, no admite devolución por cambio de opinión.`,
    'studio-tools': ({ title, spec }) =>
      `${title}${spec} – herramienta de taller elaborada con esmero por One Silk Ribbon para cintas de seda y bordado a mano. Envío con seguimiento (7–15 días laborables) y devoluciones en 14 días.`,
    'handcrafted-adornments': ({ title, spec }) =>
      `${title}${spec} – accesorio artesanal en 100 % seda de morera creado por One Silk Ribbon. Envío con seguimiento (7–15 días laborables) y devoluciones en 14 días.`,
  },
  ja: {
    'fine-silk-ribbons': ({ title, spec }) =>
      `${title}${spec}。100%マルベリーシルクを使用した極細シルクリボン（10m巻き）。リボン刺繍や繊細な手芸、ブライダル小物に最適です。アトリエより追跡付き航空便でお届け（発送後7〜15営業日目安）、通常品は14日間返品対応。`,
    'hand-frayed-silk-ribbons': ({ title, spec }) =>
      `${title}${spec}。100%マルベリーシルクを手裂きで仕上げたフリンジエッジリボン（木製スプール巻き）。ウェディングブーケ、招待状、フラワーアレンジ、ギフトラッピングに最適です。追跡付き配送（7〜15営業日目安）・14日間返品対応。`,
    'vintage-inspired-ribbons': ({ title, spec }) =>
      `${title}${spec}。100%マルベリーシルクの10mmヴィンテージクリンクルリボン（約5ヤード・木製スプール付き）。ブライダルやペーパーアイテム、贈り物に上品な表情を添えます。追跡付き配送（7〜15営業日目安）・14日間返品対応。`,
    'silk-fabric': ({ title, spec }) =>
      `${title}${spec}。100%マルベリーシルク生地のメートル量り売り（1mから0.1m単位で1枚続きにオーダーカット）。ドレス、ブラウス、スカーフ、洋裁に最適です。追跡付き配送（7〜15営業日目安）。オーダーカット品のためお客様都合による返品は不可となります。`,
    'studio-tools': ({ title, spec }) =>
      `${title}${spec}。シルクリボンや手刺繍のために丁寧に仕上げた One Silk Ribbon のアトリエ道具です。追跡付き配送（7〜15営業日目安）・14日間返品対応。`,
    'handcrafted-adornments': ({ title, spec }) =>
      `${title}${spec}。100%マルベリーシルクで仕立てた One Silk Ribbon の手作りアクセサリーです。追跡付き配送（7〜15営業日目安）・14日間返品対応。`,
  },
  zh: {
    'fine-silk-ribbons': ({ title, spec }) =>
      `${title}${spec}，100% 桑蚕丝细丝带（10米装），适合丝带刺绣、精细手工与礼盒装饰。工作室直发全程追踪空运（7–15个工作日），标准品支持14天退货。`,
    'hand-frayed-silk-ribbons': ({ title, spec }) =>
      `${title}${spec}，100% 桑蚕丝手工手撕毛边丝带（配复古木轴），适合新娘手捧花、婚礼请柬与花艺包装。全程追踪空运（7–15个工作日），标准品支持14天退货。`,
    'vintage-inspired-ribbons': ({ title, spec }) =>
      `${title}${spec}，10mm 手工褶皱古董感桑蚕丝丝带（约5码，配木轴），适合婚礼纸品与手作礼盒。全程追踪空运（7–15个工作日），标准品支持14天退货。`,
    'silk-fabric': ({ title, spec }) =>
      `${title}${spec}，100% 桑蚕丝真丝面料按米定制裁切（1米起订，支持0.1米递增连续不拼接裁切）。全程追踪空运（7–15个工作日），定制裁切面料非质量问题不支持无理由退换。`,
    'studio-tools': ({ title, spec }) =>
      `${title}${spec}，One Silk Ribbon 手工工作室精选木质丝带轴与刺绣工具。全程追踪空运（7–15个工作日），支持14天退货。`,
    'handcrafted-adornments': ({ title, spec }) =>
      `${title}${spec}，One Silk Ribbon 手工桑蚕丝饰品。全程追踪空运（7–15个工作日），支持14天退货。`,
  },
}

export function localizeProductName(entries, product, fallbackName) {
  if (!entries || !Object.keys(entries).length) return fallbackName
  return productTitle(entries, product?.id, fallbackName)
}

export function localizeFeedDescription({ lang, entries, product, localizedTitle, colour = '', size = '', fallbackDescription = '' }) {
  if (!lang || lang === 'en' || !entries) return fallbackDescription
  const override = entries[`description:${product?.id}`]
  if (typeof override === 'string' && override.trim()) return override.trim()
  const templates = DESCRIPTION_TEMPLATES[lang]
  if (!templates) return fallbackDescription
  const builder = templates[product?.collection] || templates['handcrafted-adornments']
  const parts = [colour, size].filter(Boolean)
  const spec = parts.length ? ` (${parts.join(' · ')})` : ''
  return builder({ title: localizedTitle, spec })
}
