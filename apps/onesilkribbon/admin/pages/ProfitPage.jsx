'use client'
import { useUrlState } from '../lib/url-state'
import { PageHeader } from '../ui'
import ProductProfit from './products/ProductProfit'

const DEFAULTS = { q: '', collection: '', page: '1' }

export default function ProfitPage() {
  const [get, set] = useUrlState(DEFAULTS)
  return <div>
    <PageHeader title="成本与利润" subtitle="按规格管理人民币成本，按配送地区试算利润" />
    <ProductProfit initialSearch={get('q')} initialCollection={get('collection')} setFilters={set}/>
  </div>
}
