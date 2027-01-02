'use client'
// 营销：优惠码、给顾客发邮件、邮件记录。三个页签各自在独立文件里。
import { useState } from 'react'
import { useUrlState } from '../../lib/url-state'
import { PageHeader, Tabs, TabPanel } from '../../ui'
import CouponsTab from './CouponsTab'
import ComposeTab from './ComposeTab'
import EmailLogTab from './EmailLogTab'
import AbandonedTab from './AbandonedTab'

const DEFAULTS = { tab: 'coupons', q: '', kind: '', status: '', page: '1', order: '', to: '', name: '', enquiry: '', subject: '' }
const TABS = [
  { key: 'coupons', label: '优惠码' },
  { key: 'abandoned', label: '弃单挽回' },
  { key: 'email', label: '发邮件' },
  { key: 'log', label: '邮件记录' },
]

export default function MarketingPage() {
  const [dirty, setDirty] = useState(false)
  const [get, set] = useUrlState(DEFAULTS)
  const tab = TABS.some(t => t.key === get('tab')) ? get('tab') : 'coupons'
  return (
    <div>
      <PageHeader title="营销" subtitle="优惠码、弃单挽回与邮件中心" />
      <Tabs idPrefix="marketing" value={tab} onChange={v => {
        if (tab === v || (tab === 'email' && dirty && !window.confirm('邮件尚未发送，放弃草稿？'))) return
        setDirty(false)
        set({ tab: v, filter: '', days: '', q: '', kind: '', status: '', page: 1, order: '', to: '', name: '', enquiry: '', subject: '' })
      }} tabs={TABS} />
      {tab === 'coupons' && <TabPanel idPrefix="marketing" tabKey="coupons"><CouponsTab get={get} set={set} /></TabPanel>}
      {tab === 'abandoned' && <TabPanel idPrefix="marketing" tabKey="abandoned"><AbandonedTab /></TabPanel>}
      {tab === 'email' && <TabPanel idPrefix="marketing" tabKey="email"><ComposeTab onDirty={setDirty} get={get} set={set} /></TabPanel>}
      {tab === 'log' && <TabPanel idPrefix="marketing" tabKey="log"><EmailLogTab get={get} set={set} /></TabPanel>}
    </div>
  )
}
