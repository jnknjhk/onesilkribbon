'use client'

import { PageHeader, Tabs } from '@/admin/ui'
import { useUrlState } from '@/admin/lib/url-state'
import { Maintenance } from '@/admin/pages/settings/SettingsPage'
import PaymentRecovery from '@/admin/pages/settings/PaymentRecovery'

export default function OrderReview() {
  const [get, set] = useUrlState({ tab: 'orders' })
  const tab = get('tab') === 'payment' ? 'payment' : 'orders'
  return <>
    <PageHeader title="订单核对" back="/admin/orders" />
    <Tabs value={tab} onChange={value => set({ tab: value })} tabs={[
      { key: 'orders', label: '异常订单' }, { key: 'payment', label: '付款、退款与争议' },
    ]} />
    {tab === 'orders' ? <Maintenance review /> : <PaymentRecovery />}
  </>
}
