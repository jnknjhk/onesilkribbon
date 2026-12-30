import { isErased } from '@/admin/lib/erasure'
import { verifyAdmin } from '@/admin/auth'
import { siteConfig } from '@/admin/site-config'
import { supabaseAdmin } from '@osr/core/lib/supabase'
import { errorResponse } from '@osr/core/lib/api-error'
import { escapeHtml } from '@osr/core/lib/escape-html'
import { sendEmail, unsubscribeFooter } from '@/lib/email'
import { normalizeEmail, prepareUnsubscribeLinks } from '@/lib/unsubscribe'
import { auditEmail, recordAdminAction } from '@/admin/lib/audit'
import { validateEmailAttachments, validateEmailAttachmentContents, validateEmailAttachmentDetails } from '@/admin/lib/email-attachments'
import { prepareEmailAttachmentUploads, readEmailAttachments, removeEmailAttachmentUploads, validEmailAttachmentIds } from '@/admin/lib/email-attachment-storage'

const isMissingTable = error => error?.code === 'PGRST205' || error?.code === '42P01'

const styles = `
  body { margin:0; padding:0; background:#F7F3EE; font-family:'Georgia',serif; }
  .wrapper { max-width:600px; margin:0 auto; background:#ffffff; }
  .header { background:#1C1714; padding:32px 40px; text-align:center; }
  .header h1 { color:#F7F3EE; font-size:22px; font-weight:300; letter-spacing:0.3em; margin:0; text-transform:uppercase; }
  .header p { color:#B89B6A; font-size:11px; letter-spacing:0.2em; margin:8px 0 0; text-transform:uppercase; }
  .body { padding:40px; }
  .text { font-size:14px; color:#4a4039; line-height:1.9; margin-bottom:24px; white-space:pre-line; }
  .divider { border:none; border-top:1px solid #E8DDD0; margin:32px 0; }
  .footer { background:#F7F3EE; padding:24px 40px; text-align:center; }
  .footer p { font-size:11px; color:#9A8878; line-height:1.8; margin:0; }
  .footer a { color:#B89B6A; text-decoration:none; }
`

function buildHtml(subject, body, unsubscribeUrl) {
  const { brand, tagline, siteUrl, ownerEmail } = siteConfig
  const siteLabel = siteUrl.replace(/^https?:\/\//, '').replace(/\/$/, '')
  return `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><style>${styles}</style></head>
<body>
<div class="wrapper">
  <div class="header">
    <h1>${brand}</h1>
    <p>${tagline}</p>
  </div>
  <div class="body">
    <p class="text">${escapeHtml(body).replace(/\n/g, '<br>')}</p>
    <hr class="divider">
    <p style="font-size:12px;color:#9A8878;">
      Questions? Reply to this email or contact us at <a href="mailto:${ownerEmail}" style="color:#B89B6A;">${ownerEmail}</a>
    </p>
    ${unsubscribeUrl ? unsubscribeFooter(unsubscribeUrl) : ''}
  </div>
  <div class="footer">
    <p>
      <a href="${siteUrl}">${siteLabel}</a> &nbsp;·&nbsp;
      <a href="mailto:${ownerEmail}">${ownerEmail}</a>
    </p>
    <p style="margin-top:8px;">© ${new Date().getFullYear()} ${brand}. All rights reserved.</p>
    <p style="margin-top:4px;">One Silk Ribbon is a trading name of Jinan Yuanmi Trading Co., Ltd. &nbsp;·&nbsp; UK VAT No. GB511227635</p>
    <p style="margin-top:8px;">
      <a href="${siteUrl}/shipping-returns">Shipping &amp; Returns</a> &nbsp;·&nbsp;
      <a href="${siteUrl}/privacy">Privacy Policy</a> &nbsp;·&nbsp;
      <a href="${siteUrl}/terms">Terms of Service</a>
    </p>
  </div>
</div>
</body>
</html>`
}

export async function POST(req) {
  const admin = await verifyAdmin()
  if (!admin) return Response.json({ error: 'Unauthorized' }, { status: 401 })

  try {
    const multipart = /^multipart\/form-data(?:\s*;|$)/i.test(req.headers.get('content-type') || '')
    if (multipart && Number(req.headers.get('content-length')) > 4_400_000) {
      return Response.json({ error: '附件和邮件内容合计过大，请减小附件后重试' }, { status: 413 })
    }
    let input
    try {
      input = multipart ? await req.formData() : await req.json()
    } catch {
      return Response.json({ error: '无法读取邮件内容，请重新选择附件后重试' }, { status: 400 })
    }
    const { to, subject, body, orderNumber, replyToEnquiry } = multipart
      ? {
          to: input.get('to'), subject: input.get('subject'), body: input.get('body'),
          orderNumber: input.get('orderNumber'),
          replyToEnquiry: input.get('replyToEnquiry') === 'true',
        }
      : (input || {})
    if (![to, subject, body].every(value => typeof value === 'string' && value.trim())) {
      return Response.json({ error: '缺少必填字段' }, { status: 400 })
    }
    const recipient = normalizeEmail(to)
    if (!recipient || recipient.length > 254 || !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(recipient)) {
      return Response.json({ error: '收件邮箱格式不正确' }, { status: 400 })
    }
    const linkedOrder = typeof orderNumber === 'string' && orderNumber.trim() ? orderNumber.trim() : null
    let isEnquiryReply = false

    // 营销邮件必须尊重退订。带订单号的邮件或回复客户咨询视为交易/客服类，不附带营销退订脚。
    if (linkedOrder) {
      const { data: order, error } = await supabaseAdmin.from('orders').select('customer_email')
        .eq('order_number', linkedOrder).maybeSingle()
      if (error) return errorResponse(error, { tag: 'admin-email-order' })
      if (!order || isErased(order) || normalizeEmail(order.customer_email) !== recipient) {
        return Response.json({ error: '收件人和订单不匹配，请重新打开订单核对' }, { status: 409 })
      }
    } else if (replyToEnquiry === true) {
      const { data: enquiry, error: enquiryError } = await supabaseAdmin.from('contact_enquiries')
        .select('id').eq('email', recipient).limit(1).maybeSingle()
      if (enquiryError && !isMissingTable(enquiryError)) {
        return errorResponse(enquiryError, { tag: 'admin-send-email-enquiry' })
      }
      if (!enquiry) {
        return Response.json({ error: '未找到该邮箱的咨询记录，请使用常规发送。' }, { status: 409 })
      }
      isEnquiryReply = true
    } else {
      const { data: subscriber, error: subError } = await supabaseAdmin.from('subscribers')
        .select('status').eq('email', recipient).maybeSingle()
      if (subError) return errorResponse(subError, { tag: 'admin-send-email-subscriber' })
      if (subscriber?.status === 'unsubscribed') {
        return Response.json({
          error: '该邮箱已退订营销邮件。订单类通知请到订单页使用“重发”按钮。',
        }, { status: 409 })
      }
      // 退信/投诉抑制表由 Resend 事件回调维护；迁移尚未执行时保持旧行为。
      const { data: suppressed, error: suppressionError } = await supabaseAdmin.from('email_suppressions')
        .select('email').eq('email', recipient).maybeSingle()
      if (suppressionError && !isMissingTable(suppressionError)) {
        return errorResponse(suppressionError, { tag: 'admin-send-email-suppression' })
      }
      if (suppressed) {
        return Response.json({
          error: '该邮箱此前退信或投诉过，已停止发送营销邮件。订单类通知请到订单页使用“重发”按钮。',
        }, { status: 409 })
      }
    }

    const files = multipart ? input.getAll('attachments') : (input.attachments ?? [])
    const attachmentError = multipart ? validateEmailAttachments(files) : validateEmailAttachmentDetails(files)
    if (attachmentError) return Response.json({ error: attachmentError }, { status: 400 })
    if (multipart && files.reduce((total, file) => total + file.size, 0) > 4_194_304) {
      return Response.json({ error: '请刷新页面后重新添加大附件' }, { status: 413 })
    }
    const ids = multipart ? [] : files.map(file => file.id)
    if (ids.length && !validEmailAttachmentIds(ids)) return Response.json({ error: '附件引用无效' }, { status: 400 })
    let attachments = []
    if (files.length) {
      if (multipart) {
        const contents = await Promise.all(files.map(async file => Buffer.from(await file.arrayBuffer())))
        const contentError = validateEmailAttachmentContents(files.map((file, index) => ({ name: file.name, content: contents[index] })))
        if (contentError) return Response.json({ error: contentError }, { status: 400 })
        attachments = files.map((file, index) => ({ filename: file.name, content: contents[index].toString('base64') }))
      } else {
        attachments = await readEmailAttachments(admin.email, files)
        if (attachments) {
          const contentError = validateEmailAttachmentContents(attachments.map(file => ({
            name: file.filename,
            content: Buffer.from(file.content, 'base64'),
          })))
          if (contentError) {
            if (ids.length) {
              try { await removeEmailAttachmentUploads(admin.email, ids) }
              catch (error) { console.error('Email attachment cleanup failed', error?.status) }
            }
            return Response.json({ error: contentError }, { status: 400 })
          }
        }
      }
    }
    if (!attachments) return Response.json({ error: '附件上传未完成，请重试' }, { status: 409 })
    const isTransactional = Boolean(linkedOrder || isEnquiryReply)
    const unsubscribe = isTransactional ? null : await prepareUnsubscribeLinks(recipient, siteConfig.siteUrl)
    const html = buildHtml(subject, body, unsubscribe?.pageUrl || '')

    let kind = 'marketing'
    if (linkedOrder) kind = 'order_message'
    else if (isEnquiryReply) kind = 'contact'

    await sendEmail({
      to: recipient,
      cc: siteConfig.ownerEmail,
      replyTo: siteConfig.ownerEmail,
      subject,
      html,
      kind,
      orderNumber: linkedOrder,
      attachments,
      ...(unsubscribe?.headers ? { headers: unsubscribe.headers } : {}),
    })
    // 审计里不存邮件主题正文：客户可能把个人信息写进主题，删除客户时很难彻底清掉。
    await recordAdminAction(admin, 'email.send', {
      targetType: 'email',
      targetId: auditEmail(recipient),
      detail: { attachments: files.length, linkedOrder: !!linkedOrder, subjectLength: subject.length },
    })
    if (ids.length) {
      try { await removeEmailAttachmentUploads(admin.email, ids) }
      catch (error) { console.error('Email attachment cleanup failed', error?.status) }
    }
    return Response.json({ success: true })
  } catch (err) {
    return errorResponse(err, { tag: 'admin-send-email' })
  }
}

export async function PUT(req) {
  const admin = await verifyAdmin()
  if (!admin) return Response.json({ error: 'Unauthorized' }, { status: 401 })
  const files = await req.json().catch(() => null)
  const message = validateEmailAttachmentDetails(files)
  if (message) return Response.json({ error: message }, { status: 400 })
  try {
    const uploads = await prepareEmailAttachmentUploads(admin.email, files.length)
    return Response.json({ uploads }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (err) {
    return errorResponse(err, { tag: 'admin-email-attachments-prepare' })
  }
}

export async function DELETE(req) {
  const admin = await verifyAdmin()
  if (!admin) return Response.json({ error: 'Unauthorized' }, { status: 401 })
  const ids = await req.json().catch(() => null)
  if (!validEmailAttachmentIds(ids)) return Response.json({ error: '附件引用无效' }, { status: 400 })
  try {
    await removeEmailAttachmentUploads(admin.email, ids)
    return Response.json({ success: true })
  } catch (err) {
    return errorResponse(err, { tag: 'admin-email-attachments-remove' })
  }
}
