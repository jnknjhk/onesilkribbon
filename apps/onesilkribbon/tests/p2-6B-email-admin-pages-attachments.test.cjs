const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const app = path.resolve(__dirname, '..')
const read = file => fs.readFileSync(path.join(app, file), 'utf8').replace(/\r\n/g, '\n')

function loadAttachments() {
  const source = read('admin/lib/email-attachments.js').replace(/^export (?=const |function |async function)/gm, '')
  return new Function(source + ';return { EMAIL_ATTACHMENT_ACCEPT, validateEmailAttachments, validateEmailAttachmentDetails, validateEmailAttachmentContents }')()
}

function mailRoute(storage = {}, supabaseAdmin = {
  from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) }),
}) {
  const attachments = loadAttachments()
  const sent = []
  const bindings = {
    verifyAdmin: async () => ({ email: 'owner@example.test' }),
    isErased: () => false,
    siteConfig: { brand: 'Test Shop', tagline: 'Tagline', ownerEmail: 'owner@example.test', siteUrl: 'https://shop.example.test' },
    supabaseAdmin,
    errorResponse: error => { throw error },
    escapeHtml: value => value,
    sendEmail: async message => { sent.push(message); return { id: 'mock-message' } },
    unsubscribeFooter: () => '',
    normalizeEmail: value => String(value || '').trim().toLowerCase(),
    prepareUnsubscribeLinks: async () => ({
      token: 'c'.repeat(64),
      pageUrl: 'https://shop.example.test/unsubscribe?token=' + 'c'.repeat(64),
      apiUrl: 'https://shop.example.test/api/unsubscribe?token=' + 'c'.repeat(64),
      headers: {},
    }),
    auditEmail: () => 'email-hash',
    recordAdminAction: async () => {},
    validateEmailAttachments: attachments.validateEmailAttachments,
    validateEmailAttachmentDetails: attachments.validateEmailAttachmentDetails,
    validateEmailAttachmentContents: attachments.validateEmailAttachmentContents,
    prepareEmailAttachmentUploads: async () => [],
    readEmailAttachments: async () => null,
    removeEmailAttachmentUploads: async () => {},
    validEmailAttachmentIds: () => true,
    ...storage,
  }
  const source = read('app/api/admin/send-email/route.js')
    .replace(/^import .*$/gm, '')
    .replace(/^export /gm, '')
  const POST = new Function(...Object.keys(bindings), source + ';return POST')(...Object.values(bindings))
  return { POST, sent }
}

test('attachment content validation checks magic bytes and rejects renamed executables or HTML', () => {
  const checks = loadAttachments()
  const valid = {
    'document.pdf': Buffer.from('%PDF-1.7\nbody'),
    'photo.jpg': Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00]),
    'photo.jpeg': Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0x00]),
    'image.png': Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]),
    'image.gif': Buffer.from('GIF89a\u0000'),
    'image.webp': Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBPdata')]),
    'sheet.docx': Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from('[Content_Types].xml word/document.xml')]),
    'sheet.xlsx': Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from('[Content_Types].xml xl/workbook.xml')]),
    'notes.txt': Buffer.from('Plain text notes\nSecond line'),
    'contacts.csv': Buffer.from('Email,Status\nbuyer@example.test,Verified\n'),
  }
  for (const [name, content] of Object.entries(valid)) {
    assert.equal(checks.validateEmailAttachmentContents([{ name, content }]), '', name)
  }
  assert.equal(checks.validateEmailAttachmentContents([]), '')
  assert.notEqual(checks.validateEmailAttachmentContents(null), '')

  const invalid = [
    ['invoice.pdf', Buffer.from('MZ\u0090\u0000 executable')],
    ['invoice.pdf', Buffer.from('<html><script>alert(1)</script></html>')],
    ['image.png', Buffer.from('not a png')],
    ['image.jpg', Buffer.from('GIF89a not a jpg')],
    ['document.docx', Buffer.from('not a zip')],
    ['document.docx', Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00])],
    ['notes.txt', Buffer.from('MZ\u0090\u0000 executable')],
    ['notes.txt', Buffer.from('<html><body>x</body></html>')],
    ['contacts.csv', Buffer.from('<script>alert(1)</script>')],
    ['image.svg', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')],
  ]
  for (const [name, content] of invalid) {
    assert.notEqual(checks.validateEmailAttachmentContents([{ name, content }]), '', name)
  }

  assert.match(checks.validateEmailAttachmentDetails([{ name: 'script.exe', size: 10 }]), /不支持此附件格式/)
  assert.equal(checks.validateEmailAttachmentDetails([{ name: 'document.pdf', size: 10 }]), '')
})

test('admin email route validates attachment contents for multipart and stored uploads before sending', async () => {
  const fields = { to: 'buyer@example.test', subject: 'Documents', body: 'Attached' }
  const formRequest = files => {
    const form = new FormData()
    for (const [key, value] of Object.entries(fields)) form.set(key, value)
    for (const file of files) form.append('attachments', file)
    return new Request('https://shop.example.test/api/admin/send-email', { method: 'POST', body: form })
  }

  const { POST, sent } = mailRoute()
  const fake = await POST(formRequest([new File([Buffer.from('MZ executable')], 'invoice.pdf')]))
  assert.equal(fake.status, 400)
  assert.equal(sent.length, 0)

  const script = await POST(formRequest([new File([Buffer.from('<html><script>x</script></html>')], 'notes.txt')]))
  assert.equal(script.status, 400)
  assert.equal(sent.length, 0)

  const ok = await POST(formRequest([new File([Buffer.from('%PDF-1.7\nreal pdf')], 'invoice.pdf')]))
  assert.equal(ok.status, 200)
  assert.equal(sent.length, 1)
  assert.equal(sent[0].attachments[0].filename, 'invoice.pdf')

  let removed = 0
  const stored = mailRoute({
    readEmailAttachments: async () => [{ filename: 'invoice.pdf', content: Buffer.from('not a pdf').toString('base64') }],
    removeEmailAttachmentUploads: async () => { removed++ },
  })
  const storedBad = await stored.POST(new Request('https://shop.example.test/api/admin/send-email', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ...fields, attachments: [{ id: 'file-id', name: 'invoice.pdf', size: 9 }] }),
  }))
  assert.equal(storedBad.status, 400)
  assert.equal(stored.sent.length, 0)
  assert.equal(removed, 1)
})

test('admin marketing email honours suppressed recipients while tolerating a missing suppression table', async () => {
  const fields = { to: 'buyer@example.test', subject: 'News', body: 'Hello' }
  const request = () => new Request('https://shop.example.test/api/admin/send-email', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(fields),
  })
  const makeAdmin = rows => ({
    from: table => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({ data: rows[table] ?? null, error: null }),
        }),
      }),
    }),
  })

  const suppressed = mailRoute({}, makeAdmin({ email_suppressions: { email: fields.to } }))
  const blocked = await suppressed.POST(request())
  assert.equal(blocked.status, 409)
  assert.equal(suppressed.sent.length, 0)

  const missingTable = mailRoute({}, {
    from: table => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => table === 'email_suppressions'
            ? { data: null, error: { code: 'PGRST205' } }
            : { data: null, error: null },
        }),
      }),
    }),
  })
  const allowed = await missingTable.POST(request())
  assert.equal(allowed.status, 200)
  assert.equal(missingTable.sent.length, 1)
})
