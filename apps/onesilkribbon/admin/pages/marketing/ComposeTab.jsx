'use client'
// 从订单页点"给顾客发邮件"会带上 ?order=订单号，从客户页带 ?to=邮箱&name=姓名，
// 选模板时 {姓名}{订单号}{快递单号}{快递公司} 自动填好；发送前还剩 {…} 就拦下来
import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { useAdminConfig } from '../../config'
import { api } from '../../lib/api'
import { EMAIL_ATTACHMENT_ACCEPT, MAX_EMAIL_ATTACHMENT_MB, validateEmailAttachments } from '../../lib/email-attachments'
import { sendAdminEmail } from '../../lib/upload-email-attachments'
import { Card, Checkbox, Field, Input, Textarea, Button, Modal, Notice, useUnsavedWarning, useToast, styles as s } from '../../ui'

export default function ComposeTab({ get, set, onDirty }) {
  const cfg = useAdminConfig()
  const toast = useToast()
  const orderNumber = get('order')
  const [ctx, setCtx] = useState({ to: get('to'), name: get('name').split(' ')[0], order: null })
  const [to, setTo] = useState(get('to'))
  const [subject, setSubject] = useState(get('subject') || '')
  const [body, setBody] = useState('')
  const [replyToEnquiry, setReplyToEnquiry] = useState(!orderNumber && get('enquiry') === '1')
  const [template, setTemplate] = useState('')
  const [sending, setSending] = useState(false)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [error, setError] = useState('')
  const [attachments, setAttachments] = useState([])
  const [attachmentError, setAttachmentError] = useState('')
  const [customers, setCustomers] = useState([])

  const dirty = !!(subject || body || attachments.length)
  useUnsavedWarning(dirty)
  useEffect(() => { onDirty(dirty) }, [dirty, onDirty])

  useEffect(() => {
    if (orderNumber || !to.trim()) return
    const controller = new AbortController()
    const timer = setTimeout(() => {
      api('/api/admin/customers?all=1&q=' + encodeURIComponent(to.trim()), { signal: controller.signal })
        .then(d => { if (!controller.signal.aborted) setCustomers(d.customers || []) })
        .catch(() => { if (!controller.signal.aborted) setCustomers([]) })
    }, 280)
    return () => { clearTimeout(timer); controller.abort() }
  }, [to, orderNumber])

  useEffect(() => {
    if (!orderNumber) return
    const controller = new AbortController()
    api(`/api/admin/orders?number=${encodeURIComponent(orderNumber)}`, { signal: controller.signal })
      .then(d => {
        const o = d.order
        setCtx({ to: o.customer_email, name: (o.shipping_name || '').split(' ')[0], order: o })
        setTo(o.customer_email)
      })
      .catch(e => { if (!controller.signal.aborted) toast.error('读取订单失败：' + e.message) })
    return () => controller.abort()
  }, [orderNumber]) // eslint-disable-line react-hooks/exhaustive-deps

  const fill = useCallback(text => {
    const o = ctx.order
    const name = (ctx.to === to && ctx.name) || (to && customers.find(c => c.email === to)?.name?.split(' ')[0]) || ''
    const values = {
      '姓名': name,
      '订单号': o?.order_number || '',
      '快递单号': o?.tracking_number || '',
      '快递公司': o?.tracking_carrier || '',
    }
    return text.replace(/\{([^}]+)\}/g, (m, k) => (values[k] ? values[k] : m))
  }, [ctx, to, customers])

  function applyTemplate(t) {
    setTemplate(t.label)
    setSubject(fill(t.subject))
    setBody(fill(t.body))
    setError('')
  }

  const leftover = useMemo(() => [...new Set(`${subject}\n${body}`.match(/\{[^}]+\}/g) || [])], [subject, body])

  function selectAttachments(event) {
    const selected = Array.from(event.currentTarget.files)
    event.currentTarget.value = ''
    if (!selected.length) return
    const next = [...attachments, ...selected]
    const message = validateEmailAttachments(next)
    setAttachmentError(message)
    if (!message) setAttachments(next)
  }

  function requestSend() {
    setError('')
    if (!to.trim() || !subject.trim() || !body.trim()) { setError('请填写收件人、主题和正文'); return }
    if (leftover.length) { setError(`还有没替换的内容：${leftover.join(' ')}，请改好再发`); return }
    if (attachmentError) return
    setConfirmOpen(true)
  }

  async function send() {
    setSending(true)
    setError('')
    try {
      await sendAdminEmail({
        to: to.trim(),
        subject,
        body,
        orderNumber: orderNumber || null,
        replyToEnquiry: !orderNumber && replyToEnquiry,
      }, attachments)
      toast.success(`邮件已发送给 ${to.trim()}`)
      setConfirmOpen(false)
      setSubject(''); setBody(''); setTemplate(''); setReplyToEnquiry(false)
      setAttachments([])
      setCtx({ to: '', name: '', order: null })
      setTo('')
      if (orderNumber || get('to') || get('enquiry') || get('subject')) set({ order: '', to: '', name: '', enquiry: '', subject: '' })
    } catch (e) {
      setConfirmOpen(false)
      setError(e.status === 413 ? '附件和邮件内容合计过大，请减小附件后重试' : '发送失败：' + e.message)
    } finally {
      setSending(false)
    }
  }

  return (
    <div className={s.split}>
      <Card title="写邮件">
        <div className={s.stack}>
          {ctx.order && (
            <Notice tone="info">
              关于订单 <Link href={`/admin/orders/${encodeURIComponent(ctx.order.order_number)}`} className={s.mono}>{ctx.order.order_number}</Link>，选模板时会自动填好姓名和订单号。
            </Notice>
          )}
          <Field label="收件人" required>
            <Input type="email" readOnly={!!orderNumber} list="osr-customer-emails" value={to} placeholder="customer@example.com" onChange={e => setTo(e.target.value)} />
            <datalist id="osr-customer-emails">
              {customers.map(c => <option key={c.email} value={c.email}>{c.name || ''}</option>)}
            </datalist>
          </Field>
          {!orderNumber && (
            <Checkbox checked={replyToEnquiry} disabled={sending} onChange={setReplyToEnquiry}>
              回复顾客官网联系留言（可回复已退订营销邮件的咨询顾客，不附带营销退订页脚）
            </Checkbox>
          )}
          <Field label="主题" required>
            <Input value={subject} onChange={e => setSubject(e.target.value)} />
          </Field>
          <Field label="正文" required hint={`邮件会套上 ${cfg.brand} 的信头信尾，并抄送一份到 ${cfg.ownerEmail}`}>
            <Textarea rows={14} value={body} onChange={e => setBody(e.target.value)} />
          </Field>
          <Field label="附件" hint={`最多 5 个，合计不超过 ${MAX_EMAIL_ATTACHMENT_MB} MB。支持 PDF、常用图片、DOCX、XLSX、TXT 和 CSV。`}>
            <Input type="file" accept={EMAIL_ATTACHMENT_ACCEPT} multiple disabled={sending} onChange={selectAttachments} />
          </Field>
          {attachments.length > 0 && (
            <ul className={s.emailAttachments} aria-label="已选附件">
              {attachments.map((file, index) => (
                <li key={`${file.name}-${index}`}>
                  <span>{file.name} <small>（{Math.ceil(file.size / 1024)} KB）</small></span>
                  <Button size="sm" variant="ghost" disabled={sending} aria-label={`移除 ${file.name}`}
                    onClick={() => { setAttachments(files => files.filter((_, i) => i !== index)); setAttachmentError('') }}>移除</Button>
                </li>
              ))}
            </ul>
          )}
          {attachmentError && (
            <Notice tone="warning">
              {attachmentError}。本次选择未添加。
              <Button size="sm" variant="ghost" onClick={() => setAttachmentError('')}>关闭提示</Button>
            </Notice>
          )}
          {leftover.length > 0 && <Notice tone="warning">把 {leftover.join(' ')} 换成实际内容后才能发送</Notice>}
          {error && <Notice tone="danger">{error}</Notice>}
          <div><Button variant="primary" icon="send" loading={sending} disabled={!!attachmentError} onClick={requestSend}>预览并发送</Button></div>
        </div>
      </Card>
      <Modal
        open={confirmOpen}
        title="确认发送邮件"
        onClose={sending ? undefined : () => setConfirmOpen(false)}
        width={560}
        footer={<>
          <Button disabled={sending} onClick={() => setConfirmOpen(false)}>返回修改</Button>
          <Button variant="primary" icon="send" loading={sending} onClick={send}>确认发送</Button>
        </>}
      >
        <div className={s.stack}>
          <dl className={s.kv}>
            <dt>收件人</dt><dd className={s.mono}>{to.trim()}</dd>
            <dt>主题</dt><dd>{subject}</dd>
            {attachments.length > 0 && <><dt>附件</dt><dd>{attachments.map(f => f.name).join('、')}</dd></>}
          </dl>
          <div style={{ padding: 14, borderRadius: 8, background: 'var(--bg, #f7f5f2)', border: '1px solid var(--border)', whiteSpace: 'pre-wrap', fontSize: 13, lineHeight: 1.7, maxHeight: 260, overflowY: 'auto' }}>
            {body}
          </div>
          <div className={s.fieldHint}>邮件发出后不可撤回，同时会抄送一份到 {cfg.ownerEmail}。</div>
        </div>
      </Modal>
      <Card title="模板" subtitle="点一下套用，可以接着修改">
        <div className={s.stack} style={{ gap: 8 }}>
          {cfg.emailTemplates.map(t => (
            <Button key={t.label} block variant={template === t.label ? 'primary' : 'secondary'} onClick={() => applyTemplate(t)}>{t.label}</Button>
          ))}
          <Button block variant="ghost" disabled={sending}
            onClick={() => { setTemplate(''); setSubject(''); setBody(''); setAttachments([]); setAttachmentError('') }}>清空</Button>
        </div>
      </Card>
    </div>
  )
}
