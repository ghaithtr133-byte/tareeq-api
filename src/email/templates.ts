import type {
  AdminSubmissionDetailsLinks,
  EmailMessage,
  EmailNotificationJob,
} from './types.js'

const escapeHtml = (value: string) => value
  .replaceAll('&', '&amp;')
  .replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;')
  .replaceAll('"', '&quot;')
  .replaceAll("'", '&#39;')

const layout = (heading: string, paragraphs: string[]) => `<!doctype html>
<html lang="ar" dir="rtl">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;background:#f5f7fa;color:#17233c;font-family:Tahoma,Arial,sans-serif">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f5f7fa;padding:24px 12px">
    <tr><td align="center">
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;background:#ffffff;border:1px solid #e3e8ef;border-radius:12px;overflow:hidden">
        <tr><td style="background:#102a43;color:#ffffff;padding:22px 28px;border-bottom:3px solid #c7a64a">
          <div style="font-size:14px;color:#f2dc9b">أكاديمية طريق</div>
          <h1 style="margin:6px 0 0;font-size:22px">${heading}</h1>
        </td></tr>
        <tr><td style="padding:26px 28px;font-size:16px;line-height:1.9">
          ${paragraphs.filter(Boolean).map((paragraph) => `<p style="margin:0 0 14px">${paragraph}</p>`).join('')}
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`

const applicationLabel = (type: 'UNIVERSITY_ADMISSION' | 'SCHOLARSHIP_ASSISTANCE') =>
  type === 'UNIVERSITY_ADMISSION' ? 'القبول الجامعي' : 'المساعدة في المنح الدراسية'

const detailUrl = (template: string | undefined, id: string) =>
  template?.replaceAll('{id}', encodeURIComponent(id))

const mailtoLink = (email: string) => `<a href="mailto:${encodeURIComponent(email)}" dir="ltr" style="color:#0f4c81">${escapeHtml(email)}</a>`

const optionalHtmlDetail = (label: string, value: string | null) =>
  value ? `<p style="margin:0 0 8px"><strong>${label}:</strong> ${escapeHtml(value)}</p>` : ''

const optionalTextDetail = (label: string, value: string | null) =>
  value ? `${label}: ${value}` : null

const messageHtml = (message: string) => `<div style="margin:0;white-space:pre-wrap;overflow-wrap:anywhere">${escapeHtml(message)}</div>`

const detailsLinkHtml = (url: string | undefined, label: string) =>
  url ? `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;background:#102a43;color:#ffffff;padding:10px 16px;border-radius:6px;text-decoration:none">${label}</a>` : ''

const applicationStudent = (job: EmailNotificationJob): EmailMessage => {
  if (!job.application) throw new Error('Application notification is missing its source record.')
  const name = escapeHtml(job.application.fullName)
  const type = applicationLabel(job.application.applicationType)
  const subject = 'تأكيد استلام طلب المساعدة — أكاديمية طريق'
  return {
    to: job.recipient,
    subject,
    html: layout('تم استلام طلبك', [
      `مرحباً ${name}،`,
      `استلمنا طلبك المتعلق بـ <strong>${type}</strong>.`,
      'هذا الطلب هو طلب مساعدة عبر أكاديمية طريق، ولا يُعد قبولاً أو تأكيداً من جامعة أو جهة مانحة.',
      'سيتم التعامل مع المعلومات المقدمة وفق مسار المتابعة المتاح، دون ضمان مدة معالجة محددة.',
    ]),
    text: `مرحباً ${job.application.fullName}،\n\nاستلمنا طلبك المتعلق بـ ${type}.\n\nهذا الطلب هو طلب مساعدة عبر أكاديمية طريق، ولا يُعد قبولاً أو تأكيداً من جامعة أو جهة مانحة.\n\nسيتم التعامل مع المعلومات المقدمة وفق مسار المتابعة المتاح، دون ضمان مدة معالجة محددة.`,
  }
}

const applicationAdmin = (
  job: EmailNotificationJob,
  links: AdminSubmissionDetailsLinks,
): EmailMessage => {
  if (!job.application) throw new Error('Application notification is missing its source record.')
  const { application } = job
  const type = applicationLabel(application.applicationType)
  const url = detailUrl(links.applicationDetailsUrlTemplate, application.id)
  const details = [
    `<p style="margin:0 0 8px"><strong>الاسم:</strong> ${escapeHtml(application.fullName)}</p>`,
    `<p style="margin:0 0 8px"><strong>البريد الإلكتروني:</strong> ${mailtoLink(application.email)}</p>`,
    `<p style="margin:0 0 8px"><strong>نوع الطلب:</strong> ${type}</p>`,
    optionalHtmlDetail('رقم الهاتف', application.phone),
    optionalHtmlDetail('المستوى الدراسي', application.studyLevel),
    optionalHtmlDetail('التخصص المرغوب', application.intendedMajor),
  ].filter(Boolean).join('')
  const textDetails = [
    `الاسم: ${application.fullName}`,
    `البريد الإلكتروني: ${application.email}`,
    `نوع الطلب: ${type}`,
    optionalTextDetail('رقم الهاتف', application.phone),
    optionalTextDetail('المستوى الدراسي', application.studyLevel),
    optionalTextDetail('التخصص المرغوب', application.intendedMajor),
  ].filter((value): value is string => value !== null)
  return {
    to: job.recipient,
    subject: 'طلب مساعدة طلابية جديد — أكاديمية طريق',
    html: layout('طلب مساعدة جديد', [
      'تم استلام طلب مساعدة طلابية جديد.',
      `<div style="margin:0 0 14px;border:1px solid #e3e8ef;border-radius:8px;padding:14px">${details}</div>`,
      '<strong>تفاصيل الطلب:</strong>',
      messageHtml(application.message),
      detailsLinkHtml(url, 'عرض طلب التقديم'),
    ]),
    text: [
      'تم استلام طلب مساعدة طلابية جديد.',
      ...textDetails,
      'تفاصيل الطلب:',
      application.message,
      ...(url ? [`عرض طلب التقديم: ${url}`] : []),
    ].join('\n'),
  }
}

const inquiryStudent = (job: EmailNotificationJob): EmailMessage => {
  if (!job.inquiry) throw new Error('Inquiry notification is missing its source record.')
  const name = escapeHtml(job.inquiry.fullName)
  return {
    to: job.recipient,
    subject: 'تأكيد استلام استفسارك — أكاديمية طريق',
    html: layout('تم استلام استفسارك', [
      `مرحباً ${name}،`,
      'استلمنا استفسارك المرسل إلى أكاديمية طريق.',
      'هذا التأكيد يعني أن الاستفسار حُفظ بنجاح، ولا يتضمن وعداً بمدة رد محددة.',
    ]),
    text: `مرحباً ${job.inquiry.fullName}،\n\nاستلمنا استفسارك المرسل إلى أكاديمية طريق.\n\nهذا التأكيد يعني أن الاستفسار حُفظ بنجاح، ولا يتضمن وعداً بمدة رد محددة.`,
  }
}

const inquiryAdmin = (
  job: EmailNotificationJob,
  links: AdminSubmissionDetailsLinks,
): EmailMessage => {
  if (!job.inquiry) throw new Error('Inquiry notification is missing its source record.')
  const { inquiry } = job
  const url = detailUrl(links.inquiryDetailsUrlTemplate, inquiry.id)
  const details = [
    `<p style="margin:0 0 8px"><strong>الاسم:</strong> ${escapeHtml(inquiry.fullName)}</p>`,
    `<p style="margin:0 0 8px"><strong>البريد الإلكتروني:</strong> ${mailtoLink(inquiry.email)}</p>`,
    '<p style="margin:0 0 8px"><strong>نوع الطلب:</strong> استفسار عام</p>',
    `<p style="margin:0 0 8px"><strong>الموضوع:</strong> ${escapeHtml(inquiry.subject)}</p>`,
    optionalHtmlDetail('رقم الهاتف', inquiry.phone),
  ].filter(Boolean).join('')
  const textDetails = [
    `الاسم: ${inquiry.fullName}`,
    `البريد الإلكتروني: ${inquiry.email}`,
    'نوع الطلب: استفسار عام',
    `الموضوع: ${inquiry.subject}`,
    optionalTextDetail('رقم الهاتف', inquiry.phone),
  ].filter((value): value is string => value !== null)
  return {
    to: job.recipient,
    subject: 'استفسار طلابي جديد — أكاديمية طريق',
    html: layout('استفسار جديد', [
      'تم استلام استفسار طلابي جديد.',
      `<div style="margin:0 0 14px;border:1px solid #e3e8ef;border-radius:8px;padding:14px">${details}</div>`,
      '<strong>نص الاستفسار:</strong>',
      messageHtml(inquiry.message),
      detailsLinkHtml(url, 'عرض الاستفسار'),
    ]),
    text: [
      'تم استلام استفسار طلابي جديد.',
      ...textDetails,
      'نص الاستفسار:',
      inquiry.message,
      ...(url ? [`عرض الاستفسار: ${url}`] : []),
    ].join('\n'),
  }
}

export const renderEmailNotification = (
  job: EmailNotificationJob,
  links: AdminSubmissionDetailsLinks = {},
): EmailMessage => {
  switch (job.type) {
    case 'APPLICATION_ADMIN': return applicationAdmin(job, links)
    case 'APPLICATION_STUDENT': return applicationStudent(job)
    case 'INQUIRY_ADMIN': return inquiryAdmin(job, links)
    case 'INQUIRY_STUDENT': return inquiryStudent(job)
  }
}
