'use client'

import { useSearchParams } from 'next/navigation'
import ProfitSettings from '@/admin/pages/settings/ProfitSettings'
import { PageHeader } from '@/admin/ui'

export default function ProfitPage() {
  const params = useSearchParams()
  return <>
    <PageHeader title="利润管理" subtitle="按规格录入人民币成本，比较不同地区的订单收益" />
    <ProfitSettings initialSearch={params.get('q') || ''} initialCollection={params.get('collection') || ''} />
  </>
}
