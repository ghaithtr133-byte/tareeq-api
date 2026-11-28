import { randomUUID } from 'node:crypto'

import { contentCreateSchemas } from '../src/content/schemas.js'

const API_ORIGIN = 'https://api.tareeq-academy.com'
const API_BASE = `${API_ORIGIN}/api/v1`
const ADMIN_ORIGIN = 'https://admin.tareeq-academy.com'
const ARTICLE_PREFIX = 'ta42-production-verify-'

type Role = 'ADMIN' | 'SUPER_ADMIN'
type ContentResource = 'countries' | 'universities' | 'scholarships' | 'services' | 'articles'
type FixtureStatus = 'DRAFT' | 'ARCHIVED'
type Json = Record<string, unknown>
type ApiResult<T> = { status: number; body: T | null }
type Credentials = { email: string; password: string }
type Session = { cookies: Map<string, string> }
type ContentReference = { id: string }
type UniversityReference = ContentReference & { countryId: string }
type CreatedArticle = { id: string; slug: string }
type CreatedContent = { id: string; slug: string }
type ArticleDetail = CreatedArticle & { status: string; countryId: string | null; universityId: string | null; scholarshipIds: string[] }
type ServiceDetail = { id: string; slug: string; detailItems?: Array<{ id: string }> }
type ScholarshipOption = { code: string }
type AuditEntry = { action: string; resourceId: string }
type DeletionResult = { id: string; impact: { outcome: string; items: Array<{ resourceType: string; effect: string; code: string }> } }

const results: Array<{ scenario: string; status: 'PASS' | 'FAIL' | 'BLOCKED'; detail: string }> = []

const requireEnv = (name: string) => {
  const value = process.env[name]?.trim()
  if (!value) throw new Error(`Missing required environment variable: ${name}.`)
  return value
}

const safeMessage = (error: unknown) => error instanceof Error ? error.message.replace(/https?:\/\/[^\s]+/g, '[url]') : 'Unknown error'

const cookieHeader = (session: Session) => [...session.cookies.entries()].map(([name, value]) => `${name}=${value}`).join('; ')

const storeCookies = (session: Session, response: Response) => {
  for (const setCookie of response.headers.getSetCookie()) {
    const [pair] = setCookie.split(';', 1)
    if (!pair) continue
    const separator = pair.indexOf('=')
    if (separator > 0) session.cookies.set(pair.slice(0, separator), pair.slice(separator + 1))
  }
}

const request = async <T>(
  session: Session,
  method: 'GET' | 'POST' | 'DELETE',
  path: string,
  payload?: unknown,
): Promise<ApiResult<T>> => {
  const headers: Record<string, string> = { Accept: 'application/json', Origin: ADMIN_ORIGIN }
  const cookies = cookieHeader(session)
  if (cookies) headers.Cookie = cookies
  if (payload !== undefined) headers['Content-Type'] = 'application/json'
  const response = await fetch(`${API_BASE}${path}`, {
    method,
    headers,
    ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
  })
  storeCookies(session, response)
  const body = await response.json().catch(() => null) as T | null
  return { status: response.status, body }
}

const safeErrorSummary = (body: unknown) => {
  if (!body || typeof body !== 'object' || !('error' in body)) return ''
  const error = (body as { error?: unknown }).error
  if (!error || typeof error !== 'object') return ''
  const code = 'code' in error && typeof error.code === 'string' ? error.code : 'UNKNOWN_ERROR'
  const details = 'details' in error && error.details && typeof error.details === 'object' ? error.details as { fields?: unknown } : undefined
  const fieldPaths = details?.fields && typeof details.fields === 'object' ? Object.keys(details.fields as Record<string, unknown>) : []
  return ` Error=${code}${fieldPaths.length ? `; fields=${fieldPaths.join(',')}` : ''}.`
}

const expectStatus = <T>(result: ApiResult<T>, expected: number, description: string) => {
  if (result.status !== expected) throw new Error(`${description}: expected HTTP ${expected}, received HTTP ${result.status}.${safeErrorSummary(result.body)}`)
  return result.body
}

const envelopeData = <T>(body: unknown, description: string) => {
  if (!body || typeof body !== 'object' || !('success' in body) || (body as { success?: unknown }).success !== true || !('data' in body)) {
    throw new Error(`${description}: expected a successful API envelope.`)
  }
  return (body as { data: T }).data
}

const envelopeErrorCode = (body: unknown) => {
  if (!body || typeof body !== 'object' || !('error' in body)) return undefined
  const error = (body as { error?: unknown }).error
  return error && typeof error === 'object' && 'code' in error ? (error as { code?: unknown }).code : undefined
}

const login = async (role: Role, credentials: Credentials) => {
  const session: Session = { cookies: new Map() }
  const result = await request<{ success: boolean; data: { user: { role: Role } } }>(session, 'POST', '/auth/login', credentials)
  const body = expectStatus(result, 200, `${role} login`)
  const data = envelopeData<{ user: { role: Role } }>(body, `${role} login`)
  if (data.user.role !== role) throw new Error(`${role} login: received an unexpected role.`)
  if (!session.cookies.has('tareeq_access') || !session.cookies.has('tareeq_refresh')) throw new Error(`${role} login: required session cookies were not set.`)
  return session
}

const logout = async (session: Session) => {
  try {
    await request(session, 'POST', '/auth/logout')
  } catch {
    // The verification result must not conceal an earlier scenario result;
    // logout is only best-effort session cleanup.
  }
}

const firstReference = async (session: Session, resource: 'countries' | 'universities' | 'scholarships') => {
  const result = await request<{ success: boolean; data: { items: ContentReference[] } }>(session, 'GET', `/admin/${resource}?page=1&limit=1`)
  const data = envelopeData<{ items: ContentReference[] }>(expectStatus(result, 200, `read ${resource}`), `read ${resource}`)
  const record = data.items[0]
  if (!record?.id) throw new Error(`No existing ${resource} record is available for the approved Article association test.`)
  return record
}

const getById = async (session: Session, resource: 'countries' | 'universities' | 'scholarships', id: string) =>
  request<{ success: boolean; data: ContentReference }>(session, 'GET', `/admin/${resource}/${id}`)

const universityCountry = async (session: Session, universityId: string) => {
  const result = await request<{ success: boolean; data: UniversityReference }>(session, 'GET', `/admin/universities/${universityId}`)
  const university = envelopeData<UniversityReference>(expectStatus(result, 200, 'read selected university'), 'read selected university')
  if (!university.countryId) throw new Error('Selected University has no countryId; Article creation was not attempted.')
  const country = await getById(session, 'countries', university.countryId)
  return envelopeData<ContentReference>(expectStatus(country, 200, 'read selected university country'), 'read selected university country')
}

const slugFor = (resource: ContentResource) => `${ARTICLE_PREFIX}${resource}-${randomUUID()}`

const resourceAudit = (resource: ContentResource) => ({
  countries: { action: 'content.countries.hard_deleted', resourceType: 'COUNTRY' },
  universities: { action: 'content.universities.hard_deleted', resourceType: 'UNIVERSITY' },
  scholarships: { action: 'content.scholarships.hard_deleted', resourceType: 'SCHOLARSHIP' },
  services: { action: 'content.services.hard_deleted', resourceType: 'SERVICE' },
  articles: { action: 'content.articles.hard_deleted', resourceType: 'ARTICLE' },
})[resource]

const activeScholarshipOption = async (session: Session, type: 'STUDY_LEVEL' | 'FUNDING_TYPE') => {
  const result = await request<{ success: boolean; data: { items: ScholarshipOption[] } }>(session, 'GET', `/admin/scholarship-options?type=${type}&activeOnly=true`)
  const data = envelopeData<{ items: ScholarshipOption[] }>(expectStatus(result, 200, `read active ${type} options`), `read active ${type} options`)
  const option = data.items[0]
  if (!option?.code) throw new Error(`No active ${type} option is available; Scholarship fixture creation was not attempted.`)
  return option.code
}

const fixturePayload = async (session: Session, resource: ContentResource, status: FixtureStatus) => {
  const slug = slugFor(resource)
  const label = slug.slice(-12)
  switch (resource) {
    case 'countries':
      return { slug, payload: { nameAr: `بلد تحقق ${label}`, introductionAr: 'محتوى اختبار مؤقت للحذف الآمن.', detailsAr: 'تفاصيل اختبار مؤقتة للحذف الآمن.', status } }
    case 'universities': {
      const country = await firstReference(session, 'countries')
      return { slug, payload: { nameAr: `جامعة تحقق ${label}`, officialName: `TA42 Verification University ${label}`, countryId: country.id, cityAr: 'مدينة تحقق', overviewAr: 'نظرة عامة لاختبار الحذف الآمن.', status } }
    }
    case 'scholarships': {
      const [studyLevel, fundingType] = await Promise.all([activeScholarshipOption(session, 'STUDY_LEVEL'), activeScholarshipOption(session, 'FUNDING_TYPE')])
      return { slug, payload: { titleAr: `منحة تحقق ${label}`, studyLevel, fundingType, requirementsAr: 'متطلبات اختبار مؤقتة.', descriptionAr: 'وصف اختبار مؤقت للحذف الآمن.', status } }
    }
    case 'services':
      return { slug, payload: { titleAr: `خدمة تحقق ${label}`, summaryAr: 'ملخص اختبار مؤقت.', descriptionAr: 'وصف اختبار مؤقت للحذف الآمن.', status } }
    case 'articles':
      return { slug, payload: { titleAr: `مقال تحقق ${label}`, summaryAr: 'ملخص اختبار مؤقت.', bodyAr: [{ type: 'paragraph', text: 'محتوى اختبار مؤقت للحذف الآمن.' }], status } }
  }
}

const createFixture = async (session: Session, resource: ContentResource, status: FixtureStatus) => {
  const { slug, payload } = await fixturePayload(session, resource, status)
  const requestPayload = { ...payload, slug }
  const validation = contentCreateSchemas[resource].safeParse(requestPayload)
  if (!validation.success) {
    const fields = [...new Set(validation.error.issues.map((issue) => issue.path.join('.')).filter(Boolean))]
    throw new Error(`Local ${resource} fixture validation failed${fields.length ? ` for fields: ${fields.join(', ')}.` : '.'}`)
  }
  const result = await request<{ success: boolean; data: CreatedContent }>(session, 'POST', `/admin/${resource}`, requestPayload)
  const record = envelopeData<CreatedContent>(expectStatus(result, 201, `create ${status} ${resource} fixture`), `create ${status} ${resource} fixture`)
  if (!record.id || record.slug !== slug) throw new Error(`create ${status} ${resource} fixture: the returned tagged record was invalid.`)
  return record
}

const auditPreserved = async (superAdmin: Session, resource: ContentResource, id: string) => {
  const { action, resourceType } = resourceAudit(resource)
  const result = await request<{ success: boolean; data: { items: AuditEntry[] } }>(superAdmin, 'GET', `/admin/audit-logs?action=${encodeURIComponent(action)}&resourceType=${resourceType}&page=1&limit=100`)
  const data = envelopeData<{ items: AuditEntry[] }>(expectStatus(result, 200, `read ${resource} deletion audit`), `read ${resource} deletion audit`)
  if (!data.items.some((item) => item.action === action && item.resourceId === id)) throw new Error(`${resource} deletion audit: no append-only hard-delete audit record was found.`)
}

const deleteFixture = async (session: Session, resource: ContentResource, id: string, description: string) =>
  envelopeData<DeletionResult>(expectStatus(await request<{ success: boolean; data: DeletionResult }>(session, 'DELETE', `/admin/${resource}/${id}`), 200, description), description)

const assertDeleted = async (session: Session, resource: ContentResource, id: string, description: string) => {
  const lookup = await request(session, 'GET', `/admin/${resource}/${id}`)
  if (lookup.status !== 404) throw new Error(`${description}: tagged fixture still exists after deletion.`)
}

const cleanUpFixture = async (session: Session, resource: ContentResource, fixture: CreatedContent | undefined) => {
  if (!fixture) return
  const current = await request(session, 'GET', `/admin/${resource}/${fixture.id}`)
  if (current.status === 404) return
  const deleted = await request(session, 'DELETE', `/admin/${resource}/${fixture.id}`)
  if (deleted.status !== 200) results.push({ scenario: 'Fixture cleanup', status: 'FAIL', detail: `A tagged ${resource} fixture may remain: ${fixture.slug}.` })
}

const cleanUpArticle = async (session: Session, articleId: string | undefined, slug: string | undefined) => {
  if (!articleId) return
  const current = await request(session, 'GET', `/admin/articles/${articleId}`)
  if (current.status === 404) return
  const deleted = await request(session, 'DELETE', `/admin/articles/${articleId}`)
  if (deleted.status !== 200) {
    results.push({
      scenario: 'Fixture cleanup',
      status: 'FAIL',
      detail: `A tagged test Article may remain: ${slug ?? `${ARTICLE_PREFIX}<unknown-suffix>`}.`,
    })
  }
}

const verifyArticleDeletion = async (role: Role, session: Session) => {
  let articleId: string | undefined
  let slug: string | undefined
  try {
    const university = await firstReference(session, 'universities')
    const [country, scholarship] = await Promise.all([
      universityCountry(session, university.id),
      firstReference(session, 'scholarships'),
    ])
    // A UUID is lowercase and contains only schema-approved hexadecimal characters and hyphens.
    // Do not include the role name here: SUPER_ADMIN contains an underscore, which is invalid in slugs.
    const suffix = randomUUID()
    slug = `${ARTICLE_PREFIX}${suffix}`
    const created = await request<{ success: boolean; data: CreatedArticle }>(session, 'POST', '/admin/articles', {
      titleAr: `مقال تحقق TA-42 ${suffix}`,
      slug,
      summaryAr: 'مقال إنتاجي مؤقت للتحقق من حذف الارتباطات فقط.',
      bodyAr: [{ type: 'paragraph', text: 'محتوى اختبار مؤقت يُحذف ضمن نفس تشغيل التحقق.' }],
      countryId: country.id,
      universityId: university.id,
      scholarshipId: scholarship.id,
      scholarshipIds: [scholarship.id],
      status: 'PUBLISHED',
    })
    const createdData = envelopeData<CreatedArticle>(expectStatus(created, 201, `${role} Article creation`), `${role} Article creation`)
    articleId = createdData.id

    const fetched = await request<{ success: boolean; data: ArticleDetail }>(session, 'GET', `/admin/articles/${articleId}`)
    const article = envelopeData<ArticleDetail>(expectStatus(fetched, 200, `${role} Article link persistence`), `${role} Article link persistence`)
    if (article.status !== 'PUBLISHED' || article.countryId !== country.id || article.universityId !== university.id || !article.scholarshipIds.includes(scholarship.id)) {
      throw new Error(`${role} Article link persistence: the documented associations or PUBLISHED status were not retained.`)
    }

    const deletion = await request<{ success: boolean; data: { id: string; impact: { outcome: string; items: Array<{ resourceType: string; effect: string }> } } }>(session, 'DELETE', `/admin/articles/${articleId}`)
    const deleted = envelopeData<{ id: string; impact: { outcome: string; items: Array<{ resourceType: string; effect: string }> } }>(expectStatus(deletion, 200, `${role} Article deletion`), `${role} Article deletion`)
    if (deleted.id !== articleId || deleted.impact.outcome !== 'SAFE' || !deleted.impact.items.some((item) => item.resourceType === 'ARTICLE_SCHOLARSHIP' && item.effect === 'UNLINK')) {
      throw new Error(`${role} Article deletion: expected the published Article association removal to be SAFE and explicitly UNLINKed.`)
    }
    articleId = undefined

    const deletedLookup = await request(session, 'GET', `/admin/articles/${createdData.id}`)
    if (deletedLookup.status !== 404) throw new Error(`${role} Article deletion: the tagged Article still exists after HTTP 200.`)
    for (const [resource, id] of [['countries', country.id], ['universities', university.id], ['scholarships', scholarship.id]] as const) {
      const linked = await getById(session, resource, id)
      expectStatus(linked, 200, `${role} linked ${resource} preservation`)
    }
    results.push({ scenario: `${role} published linked Article deletion`, status: 'PASS', detail: 'Created, verified, and deleted one tagged Article; all linked records remained available.' })
  } catch (error) {
    results.push({ scenario: `${role} published linked Article deletion`, status: 'FAIL', detail: safeMessage(error) })
  } finally {
    await cleanUpArticle(session, articleId, slug)
  }
}

const verifySafeDeletionMatrix = async (admin: Session, superAdmin: Session) => {
  const matrix: Array<{ role: Role; resource: ContentResource; status: FixtureStatus }> = [
    { role: 'ADMIN', resource: 'countries', status: 'DRAFT' },
    { role: 'SUPER_ADMIN', resource: 'countries', status: 'ARCHIVED' },
    { role: 'SUPER_ADMIN', resource: 'universities', status: 'DRAFT' },
    { role: 'ADMIN', resource: 'universities', status: 'ARCHIVED' },
    { role: 'ADMIN', resource: 'scholarships', status: 'DRAFT' },
    { role: 'SUPER_ADMIN', resource: 'scholarships', status: 'ARCHIVED' },
    { role: 'SUPER_ADMIN', resource: 'services', status: 'DRAFT' },
    { role: 'ADMIN', resource: 'services', status: 'ARCHIVED' },
    { role: 'ADMIN', resource: 'articles', status: 'DRAFT' },
    { role: 'SUPER_ADMIN', resource: 'articles', status: 'ARCHIVED' },
  ]

  for (const entry of matrix) {
    const session = entry.role === 'ADMIN' ? admin : superAdmin
    let fixture: CreatedContent | undefined
    try {
      fixture = await createFixture(session, entry.resource, entry.status)
      const deleted = await deleteFixture(session, entry.resource, fixture.id, `${entry.role} delete ${entry.status} ${entry.resource}`)
      if (deleted.id !== fixture.id || deleted.impact.outcome !== 'SAFE') throw new Error(`${entry.role} ${entry.status} ${entry.resource}: expected a SAFE deletion impact.`)
      await assertDeleted(session, entry.resource, fixture.id, `${entry.role} ${entry.status} ${entry.resource}`)
      await auditPreserved(superAdmin, entry.resource, fixture.id)
      results.push({ scenario: `${entry.role} safe ${entry.status} ${entry.resource} deletion`, status: 'PASS', detail: 'Created and deleted one tagged fixture; its hard-delete audit record remains available.' })
      fixture = undefined
    } catch (error) {
      results.push({ scenario: `${entry.role} safe ${entry.status} ${entry.resource} deletion`, status: 'FAIL', detail: safeMessage(error) })
    } finally {
      await cleanUpFixture(session, entry.resource, fixture)
    }
  }
}

const confirmationFrom = (body: unknown) => {
  const details = (body as { error?: { details?: { confirmation?: { challengeId?: unknown; expiresAt?: unknown } } } } | null)?.error?.details
  const challengeId = details?.confirmation?.challengeId
  const expiresAt = details?.confirmation?.expiresAt
  return typeof challengeId === 'string' && typeof expiresAt === 'string' ? { challengeId, expiresAt } : undefined
}

const createDependentService = async (session: Session) => {
  const slug = slugFor('services')
  const result = await request<{ success: boolean; data: ServiceDetail }>(session, 'POST', '/admin/services', {
    titleAr: `خدمة تحقق ${slug.slice(-12)}`,
    slug,
    summaryAr: 'ملخص اختبار مؤقت لتأكيد حذف العناصر التابعة.',
    descriptionAr: 'وصف اختبار مؤقت لتأكيد سياسة الحذف.',
    detailItems: [{ kind: 'STEP', titleAr: 'خطوة اختبار مؤقتة' }],
    status: 'DRAFT',
  })
  return envelopeData<ServiceDetail>(expectStatus(result, 201, 'create dependent Service fixture'), 'create dependent Service fixture')
}

const verifyDependentRecordGuard = async (admin: Session, superAdmin: Session) => {
  let service: ServiceDetail | undefined
  try {
    service = await createDependentService(superAdmin)
    if (!service.detailItems?.length) throw new Error('Dependent Service fixture was created without its owned detail item.')

    const adminPreflight = await request<Json>(admin, 'DELETE', `/admin/services/${service.id}`)
    if (adminPreflight.status !== 409 || envelopeErrorCode(adminPreflight.body) !== 'DELETE_REQUIRES_CONFIRMATION') {
      throw new Error(`ADMIN dependent-record preflight: expected HTTP 409 DELETE_REQUIRES_CONFIRMATION, received HTTP ${adminPreflight.status}.`)
    }

    const superPreflight = await request<Json>(superAdmin, 'DELETE', `/admin/services/${service.id}`)
    const confirmation = confirmationFrom(superPreflight.body)
    if (superPreflight.status !== 409 || envelopeErrorCode(superPreflight.body) !== 'DELETE_REQUIRES_CONFIRMATION' || !confirmation) {
      throw new Error(`SUPER_ADMIN dependent-record preflight: expected HTTP 409 with a confirmation challenge, received HTTP ${superPreflight.status}.`)
    }

    const adminConfirm = await request<Json>(admin, 'POST', `/admin/services/${service.id}/hard-delete/confirm`, { challengeId: confirmation.challengeId })
    if (adminConfirm.status !== 403 || envelopeErrorCode(adminConfirm.body) !== 'FORBIDDEN') throw new Error(`ADMIN confirmation bypass: expected HTTP 403 FORBIDDEN, received HTTP ${adminConfirm.status}.`)

    const confirmed = await request<{ success: boolean; data: DeletionResult }>(superAdmin, 'POST', `/admin/services/${service.id}/hard-delete/confirm`, { challengeId: confirmation.challengeId })
    const deleted = envelopeData<DeletionResult>(expectStatus(confirmed, 200, 'SUPER_ADMIN dependent Service confirmation'), 'SUPER_ADMIN dependent Service confirmation')
    if (deleted.id !== service.id || deleted.impact.outcome !== 'REQUIRES_CONFIRMATION') throw new Error('SUPER_ADMIN confirmation did not return the expected confirmed deletion impact.')
    await assertDeleted(superAdmin, 'services', service.id, 'SUPER_ADMIN dependent Service confirmation')
    await auditPreserved(superAdmin, 'services', service.id)

    const reused = await request<Json>(superAdmin, 'POST', `/admin/services/${service.id}/hard-delete/confirm`, { challengeId: confirmation.challengeId })
    if (reused.status === 200) throw new Error('A consumed confirmation challenge unexpectedly completed a second deletion.')
    results.push({ scenario: 'Dependent-record confirmation policy', status: 'PASS', detail: 'ADMIN could not confirm; SUPER_ADMIN deleted only a tagged Service and its owned detail item; the consumed challenge could not complete again.' })
    service = undefined
  } catch (error) {
    results.push({ scenario: 'Dependent-record confirmation policy', status: 'FAIL', detail: safeMessage(error) })
  } finally {
    await cleanUpFixture(superAdmin, 'services', service)
  }
}

const verifyProtectedDependency = async (admin: Session) => {
  let country: CreatedContent | undefined
  let faqId: string | undefined
  try {
    country = await createFixture(admin, 'countries', 'DRAFT')
    const faq = await request<{ success: boolean; data: { id: string } }>(admin, 'POST', '/admin/faqs', {
      scope: 'COUNTRY', parentId: country.id, questionAr: 'سؤال اختبار حماية الحذف؟', answerAr: 'إجابة اختبار حماية الحذف.', status: 'DRAFT',
    })
    faqId = envelopeData<{ id: string }>(expectStatus(faq, 201, 'create protected dependency FAQ'), 'create protected dependency FAQ').id
    const blocked = await request<Json>(admin, 'DELETE', `/admin/countries/${country.id}`)
    const impactItems = (blocked.body as { error?: { details?: { impact?: { items?: Array<{ code?: unknown }> } } } } | null)?.error?.details?.impact?.items ?? []
    if (blocked.status !== 409 || envelopeErrorCode(blocked.body) !== 'DELETE_BLOCKED' || !impactItems.some((item) => item.code === 'COUNTRY_FAQS_RESTRICT')) {
      throw new Error(`Protected dependency deletion: expected HTTP 409 DELETE_BLOCKED with COUNTRY_FAQS_RESTRICT, received HTTP ${blocked.status}.`)
    }
    const faqDeleted = await request<Json>(admin, 'DELETE', `/admin/faqs/${faqId}`)
    expectStatus(faqDeleted, 200, 'delete protected dependency FAQ')
    faqId = undefined
    await deleteFixture(admin, 'countries', country.id, 'delete country after protected dependency cleanup')
    await assertDeleted(admin, 'countries', country.id, 'protected dependency cleanup')
    results.push({ scenario: 'Protected dependency policy', status: 'PASS', detail: 'A tagged Country with a tagged FAQ returned DELETE_BLOCKED; after explicit FAQ cleanup, only the tagged Country was deleted.' })
    country = undefined
  } catch (error) {
    results.push({ scenario: 'Protected dependency policy', status: 'FAIL', detail: safeMessage(error) })
  } finally {
    if (faqId) {
      const faqDeleted = await request(admin, 'DELETE', `/admin/faqs/${faqId}`)
      if (faqDeleted.status !== 200 && faqDeleted.status !== 404) results.push({ scenario: 'Fixture cleanup', status: 'FAIL', detail: `A tagged FAQ fixture may remain: ${faqId}.` })
    }
    await cleanUpFixture(admin, 'countries', country)
  }
}

const verifyChallengeExpiry = async (superAdmin: Session) => {
  if (process.env.TA42_VERIFY_CHALLENGE_EXPIRY !== 'true') {
    results.push({ scenario: 'Expired confirmation challenge policy', status: 'BLOCKED', detail: 'Set TA42_VERIFY_CHALLENGE_EXPIRY=true to opt into a five-minute wait using a newly created tagged Service fixture.' })
    return
  }
  let service: ServiceDetail | undefined
  try {
    service = await createDependentService(superAdmin)
    const preflight = await request<Json>(superAdmin, 'DELETE', `/admin/services/${service.id}`)
    const confirmation = confirmationFrom(preflight.body)
    if (preflight.status !== 409 || !confirmation) throw new Error(`Expiry preflight: expected HTTP 409 with a challenge, received HTTP ${preflight.status}.`)
    const delay = new Date(confirmation.expiresAt).getTime() - Date.now() + 1_000
    if (!Number.isFinite(delay) || delay < 0 || delay > 6 * 60 * 1000) throw new Error('Expiry preflight returned an unsafe challenge expiry interval.')
    await new Promise<void>((resolve) => setTimeout(resolve, delay))
    const expired = await request<Json>(superAdmin, 'POST', `/admin/services/${service.id}/hard-delete/confirm`, { challengeId: confirmation.challengeId })
    if (expired.status !== 409 || envelopeErrorCode(expired.body) !== 'DELETE_REQUIRES_CONFIRMATION') throw new Error(`Expired challenge: expected HTTP 409 DELETE_REQUIRES_CONFIRMATION, received HTTP ${expired.status}.`)
    const refreshed = confirmationFrom(expired.body)
    if (!refreshed) throw new Error('Expired challenge response did not issue the required replacement challenge for owned fixture cleanup.')
    await envelopeData<DeletionResult>(expectStatus(await request<{ success: boolean; data: DeletionResult }>(superAdmin, 'POST', `/admin/services/${service.id}/hard-delete/confirm`, { challengeId: refreshed.challengeId }), 200, 'delete expiry fixture with replacement challenge'), 'delete expiry fixture with replacement challenge')
    results.push({ scenario: 'Expired confirmation challenge policy', status: 'PASS', detail: 'An expired challenge could not delete a tagged Service; only its replacement challenge completed the cleanup.' })
    service = undefined
  } catch (error) {
    results.push({ scenario: 'Expired confirmation challenge policy', status: 'FAIL', detail: safeMessage(error) })
  } finally {
    await cleanUpFixture(superAdmin, 'services', service)
  }
}

const main = async () => {
  if (process.env.TA42_PRODUCTION_CONFIRMATION !== 'TAREEQ_TA42_PRODUCTION_APPROVED') {
    throw new Error('Refusing production mutations. Set TA42_PRODUCTION_CONFIRMATION=TAREEQ_TA42_PRODUCTION_APPROVED in the current shell.')
  }
  const adminCredentials = { email: requireEnv('INITIAL_ADMIN_EMAIL'), password: requireEnv('INITIAL_ADMIN_PASSWORD') }
  const superAdminCredentials = { email: requireEnv('INITIAL_SUPER_ADMIN_EMAIL'), password: requireEnv('INITIAL_SUPER_ADMIN_PASSWORD') }
  let admin: Session | undefined
  let superAdmin: Session | undefined
  try {
    admin = await login('ADMIN', adminCredentials)
    results.push({ scenario: 'ADMIN authentication', status: 'PASS', detail: 'Authenticated with an isolated cookie jar.' })
  } catch (error) {
    results.push({ scenario: 'ADMIN authentication', status: 'FAIL', detail: safeMessage(error) })
  }
  try {
    superAdmin = await login('SUPER_ADMIN', superAdminCredentials)
    results.push({ scenario: 'SUPER_ADMIN authentication', status: 'PASS', detail: 'Authenticated with an isolated cookie jar.' })
  } catch (error) {
    results.push({ scenario: 'SUPER_ADMIN authentication', status: 'FAIL', detail: safeMessage(error) })
  }
  try {
    if (admin && superAdmin) {
      await verifySafeDeletionMatrix(admin, superAdmin)
      await verifyProtectedDependency(admin)
      if (process.env.TA42_RERUN_SAFE_FIXTURES_ONLY !== 'true') {
        await verifyDependentRecordGuard(admin, superAdmin)
        await verifyChallengeExpiry(superAdmin)
      } else {
        console.log('INFO Skipped previously passed dependent-record and expiry checks (TA42_RERUN_SAFE_FIXTURES_ONLY=true).')
      }
      if (process.env.TA42_RERUN_ARTICLE_LINKED_VERIFICATION === 'true') {
        await verifyArticleDeletion('ADMIN', admin)
        await verifyArticleDeletion('SUPER_ADMIN', superAdmin)
      } else {
        console.log('INFO Published linked Article deletion is not rerun; the owner already verified it for both roles.')
      }
    } else {
      results.push({ scenario: 'Content deletion policy', status: 'BLOCKED', detail: 'Both authenticated roles are required.' })
    }
  } finally {
    await Promise.all([admin ? logout(admin) : undefined, superAdmin ? logout(superAdmin) : undefined])
  }
  for (const result of results) console.log(`${result.status} ${result.scenario}: ${result.detail}`)
  const failed = results.some((result) => result.status !== 'PASS')
  console.log(`TA-42 production verification ${failed ? 'FAILED' : 'PASSED'}: ${results.filter((result) => result.status === 'PASS').length} PASS, ${results.filter((result) => result.status === 'FAIL').length} FAIL, ${results.filter((result) => result.status === 'BLOCKED').length} BLOCKED.`)
  process.exitCode = failed ? 1 : 0
}

void main().catch((error) => {
  console.error(`TA-42 production verification BLOCKED: ${safeMessage(error)}`)
  process.exitCode = 1
})
