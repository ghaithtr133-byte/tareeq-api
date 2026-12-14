import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { createApp } from '../src/app.js'
import { ACCESS_COOKIE_NAME } from '../src/auth/constants.js'
import { signAccessToken } from '../src/auth/crypto.js'
import type { AuthRuntime } from '../src/auth/runtime.js'
import { AuthService } from '../src/auth/service.js'
import type { AdminRole } from '../src/auth/types.js'
import type { AuthConfig } from '../src/config/env.js'
import type { ContentRuntime } from '../src/content/runtime.js'
import { contentPatchSchemas } from '../src/content/schemas.js'
import { ContentService } from '../src/content/service.js'
import { impactItem } from '../src/content/deletion-impact.js'
import { InMemoryAuthRepository } from './helpers/in-memory-auth-repository.js'
import { InMemoryContentRepository } from './helpers/in-memory-content-repository.js'

const ORIGIN = 'https://admin.tareeq-academy.com'
const PUBLIC_ORIGIN = 'https://tareeq-academy.com'
const JWT_SECRET = 'content-api-test-secret-that-is-longer-than-thirty-two-characters'
const FIXED_NOW = new Date('2026-10-19T12:00:00.000Z')
const ADMIN_ID = 'a4a2ec6a-c2e0-48ca-99e4-d11353120b20'
const SUPER_ADMIN_ID = '11111111-1111-4111-8111-111111111111'

const config: AuthConfig = {
  databaseUrl: 'postgresql://unused:unused@localhost:5432/unused',
  jwtSecret: JWT_SECRET,
  allowedOrigins: [ORIGIN],
  publicAllowedOrigins: [PUBLIC_ORIGIN],
  isProduction: false,
}

const countryInput = (slug = 'germany') => ({
  nameAr: 'ألمانيا',
  nameEn: 'Germany',
  slug,
  introductionAr: 'مقدمة عن الدراسة في ألمانيا',
  detailsAr: 'تفاصيل الدراسة في ألمانيا',
  imageUrl: 'https://example.invalid/country.webp',
  imageAltAr: 'صورة للدراسة في ألمانيا',
  featured: false,
  status: 'DRAFT',
})

describe('content management APIs', () => {
  let app: ReturnType<typeof createApp>
  let adminToken: string
  let superAdminToken: string
  let contentRepository: InMemoryContentRepository
  let contentService: ContentService
  let clock: Date

  beforeAll(async () => {
    adminToken = await signAccessToken({ id: ADMIN_ID, role: 'ADMIN' }, JWT_SECRET)
    superAdminToken = await signAccessToken(
      { id: SUPER_ADMIN_ID, role: 'SUPER_ADMIN' },
      JWT_SECRET,
    )
  })

  beforeEach(() => {
    clock = new Date(FIXED_NOW)
    const authRepository = new InMemoryAuthRepository()
    authRepository.addUser({
      id: ADMIN_ID,
      name: 'Content Admin',
      email: 'content-admin@example.invalid',
      passwordHash: '$argon2id$test-only',
      role: 'ADMIN',
      isActive: true,
    })
    authRepository.addUser({
      id: SUPER_ADMIN_ID,
      name: 'Super Admin',
      email: 'super-admin@example.invalid',
      passwordHash: '$argon2id$test-only',
      role: 'SUPER_ADMIN',
      isActive: true,
    })
    const authRuntime: AuthRuntime = {
      getConfig: () => config,
      getService: () => new AuthService(authRepository, JWT_SECRET),
    }
    contentRepository = new InMemoryContentRepository()
    contentService = new ContentService(
      contentRepository,
      () => new Date(clock),
    )
    const contentRuntime: ContentRuntime = { getService: () => contentService }
    app = createApp({ authRuntime, contentRuntime })
  })

  const adminRequest = (
    path: string,
    method = 'GET',
    body?: unknown,
    role: AdminRole = 'ADMIN',
  ) => app.request(path, {
    method,
    headers: {
      Origin: ORIGIN,
      Cookie: `${ACCESS_COOKIE_NAME}=${role === 'ADMIN' ? adminToken : superAdminToken}`,
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })

  const createCountry = async (input: Record<string, unknown> = countryInput()) => {
    const response = await adminRequest('/api/v1/admin/countries', 'POST', input)
    const body = await response.json() as { data: { id: string; slug: string; publishedAt: string | null } }
    return { response, body }
  }

  it('labels recognized published Scholarship facets and leaves unknown values unlabeled', async () => {
    const create = (slug: string, studyLevel: string, fundingType: string, status: 'DRAFT' | 'PUBLISHED' = 'PUBLISHED') => contentService.create('scholarships', {
      titleAr: slug, slug, studyLevel, fundingType, summaryAr: 'ملخص المنحة', requirementsAr: 'متطلبات', descriptionAr: 'وصف',
      officialSourceUrl: 'https://example.invalid/source', imageAltAr: 'صورة المنحة', status,
    }, ADMIN_ID)
    await create('government-scholarship', 'ASSOCIATE_BACHELOR_MASTER_PHD', 'GOVERNMENT_FUNDED')
    await contentRepository.create('scholarships', {
      titleAr: 'stipend-scholarship', slug: 'stipend-scholarship', studyLevel: 'MASTER', fundingType: 'TUITION_AND_STIPEND', summaryAr: 'ملخص المنحة', requirementsAr: 'متطلبات', descriptionAr: 'وصف', officialSourceUrl: 'https://example.invalid/source', status: 'PUBLISHED', publishedAt: FIXED_NOW,
    }, { actorAdminId: ADMIN_ID, action: 'test.legacy.created', resourceType: 'SCHOLARSHIP', metadata: {} })
    await contentRepository.create('scholarships', {
      titleAr: 'unknown-scholarship', slug: 'unknown-scholarship', studyLevel: 'test', fundingType: 'test', summaryAr: 'ملخص المنحة', requirementsAr: 'متطلبات', descriptionAr: 'وصف', officialSourceUrl: 'https://example.invalid/source', status: 'PUBLISHED', publishedAt: FIXED_NOW,
    }, { actorAdminId: ADMIN_ID, action: 'test.legacy.created', resourceType: 'SCHOLARSHIP', metadata: {} })
    await contentRepository.create('scholarships', {
      titleAr: 'draft-scholarship', slug: 'draft-scholarship', studyLevel: 'MASTER', fundingType: 'GOVERNMENT_FUNDED', summaryAr: null, requirementsAr: 'متطلبات', descriptionAr: 'وصف', status: 'DRAFT',
    }, { actorAdminId: ADMIN_ID, action: 'test.legacy.created', resourceType: 'SCHOLARSHIP', metadata: {} })
    await expect(app.request('/api/v1/scholarships/filter-options')).resolves.toMatchObject({ status: 200 })
    const result = await contentService.scholarshipFilterOptions()
    expect(result.studyLevels).toEqual(expect.arrayContaining([
      { value: 'ASSOCIATE_BACHELOR_MASTER_PHD', labelAr: 'دبلوم مشارك، بكالوريوس، ماجستير ودكتوراه', count: 1 },
      { value: 'MASTER', labelAr: 'ماجستير', count: 1 },
      { value: 'test', labelAr: null, count: 1 },
    ]))
    expect(result.fundingTypes).toEqual(expect.arrayContaining([
      { value: 'GOVERNMENT_FUNDED', labelAr: 'ممولة حكومياً', count: 1 },
      { value: 'TUITION_AND_STIPEND', labelAr: 'رسوم دراسية ومخصصات', count: 1 },
      { value: 'test', labelAr: null, count: 1 },
    ]))
  })

  it('preserves unseeded legacy Scholarship codes on unrelated updates while rejecting new unknown or inactive selections', async () => {
    const legacy = await contentRepository.create('scholarships', {
      titleAr: 'منحة قديمة', slug: 'legacy-demo-only', studyLevel: 'test', fundingType: 'DEMO_ONLY', summaryAr: null, requirementsAr: 'متطلبات', descriptionAr: 'وصف', status: 'PUBLISHED', publishedAt: FIXED_NOW,
    }, { actorAdminId: ADMIN_ID, action: 'test.legacy.created', resourceType: 'SCHOLARSHIP', metadata: {} })
    expect((await adminRequest(`/api/v1/admin/scholarships/${legacy.id}`, 'PATCH', { descriptionAr: 'وصف محدث' })).status).toBe(200)
    const unknown = await adminRequest('/api/v1/admin/scholarships', 'POST', {
      titleAr: 'منحة غير معروفة', slug: 'new-unknown-option', studyLevel: 'test', fundingType: 'DEMO_ONLY', requirementsAr: 'متطلبات', descriptionAr: 'وصف', status: 'DRAFT',
    })
    expect(unknown.status).toBe(400)
    const inactive = contentRepository.scholarshipOptions.find((option) => option.type === 'FUNDING_TYPE' && option.code === 'FULL')!
    inactive.isActive = false
    const inactiveSelection = await adminRequest('/api/v1/admin/scholarships', 'POST', {
      titleAr: 'منحة غير نشطة', slug: 'new-inactive-option', studyLevel: 'BACHELORS', fundingType: 'FULL', requirementsAr: 'متطلبات', descriptionAr: 'وصف', status: 'DRAFT',
    })
    expect(inactiveSelection.status).toBe(400)
  })

  it('accepts Arabic-only content where English translations are optional and preserves supplied translations on partial updates', async () => {
    const arabicCountry = await createCountry({
      nameAr: 'بلد عربي فقط', slug: 'arabic-only-country', introductionAr: 'مقدمة', detailsAr: 'تفاصيل', status: 'DRAFT',
    })
    expect(arabicCountry.response.status).toBe(201)

    const arabicUniversity = await adminRequest('/api/v1/admin/universities', 'POST', {
      nameAr: 'جامعة عربية فقط', officialName: 'Arabic Only University', slug: 'arabic-only-university',
      countryId: arabicCountry.body.data.id, cityAr: 'مدينة', overviewAr: 'نظرة عامة', status: 'DRAFT',
    })
    expect(arabicUniversity.status).toBe(201)

    const arabicScholarship = await adminRequest('/api/v1/admin/scholarships', 'POST', {
      titleAr: 'منحة عربية فقط', slug: 'arabic-only-scholarship', studyLevel: 'BACHELORS', fundingType: 'FULL',
      requirementsAr: 'متطلبات', descriptionAr: 'وصف', status: 'DRAFT',
    })
    expect(arabicScholarship.status).toBe(201)

    const arabicService = await adminRequest('/api/v1/admin/services', 'POST', {
      titleAr: 'خدمة عربية فقط', slug: 'arabic-only-service', summaryAr: 'ملخص', descriptionAr: 'وصف', status: 'DRAFT',
    })
    expect(arabicService.status).toBe(201)

    const arabicArticle = await adminRequest('/api/v1/admin/articles', 'POST', {
      titleAr: 'مقال عربي فقط', slug: 'arabic-only-article', summaryAr: 'ملخص', bodyAr: [{ type: 'paragraph', text: 'نص' }], status: 'DRAFT',
    })
    expect(arabicArticle.status).toBe(201)

    const translatedCountry = await createCountry(countryInput('translated-country'))
    const countryPatch = await adminRequest(`/api/v1/admin/countries/${translatedCountry.body.data.id}`, 'PATCH', { nameAr: 'ألمانيا المحدثة' })
    await expect(countryPatch.json()).resolves.toMatchObject({ data: { nameEn: 'Germany', slug: 'translated-country' } })

    const translatedUniversity = await adminRequest('/api/v1/admin/universities', 'POST', {
      nameAr: 'جامعة مترجمة', nameEn: 'Translated University', officialName: 'Translated University', slug: 'translated-university',
      countryId: translatedCountry.body.data.id, cityAr: 'مدينة', cityEn: 'City', overviewAr: 'نظرة عامة', overviewEn: 'Overview', status: 'DRAFT',
    })
    const translatedUniversityBody = await translatedUniversity.json() as { data: { id: string } }
    const universityPatch = await adminRequest(`/api/v1/admin/universities/${translatedUniversityBody.data.id}`, 'PATCH', { nameAr: 'جامعة مترجمة محدثة' })
    await expect(universityPatch.json()).resolves.toMatchObject({ data: { nameEn: 'Translated University', cityEn: 'City', overviewEn: 'Overview', slug: 'translated-university' } })

    const translatedScholarship = await adminRequest('/api/v1/admin/scholarships', 'POST', {
      titleAr: 'منحة مترجمة', titleEn: 'Translated Scholarship', slug: 'translated-scholarship', studyLevel: 'BACHELORS', fundingType: 'FULL',
      requirementsAr: 'متطلبات', requirementsEn: 'Requirements', descriptionAr: 'وصف', descriptionEn: 'Description', status: 'DRAFT',
    })
    const translatedScholarshipBody = await translatedScholarship.json() as { data: { id: string } }
    const scholarshipPatch = await adminRequest(`/api/v1/admin/scholarships/${translatedScholarshipBody.data.id}`, 'PATCH', { titleAr: 'منحة مترجمة محدثة' })
    await expect(scholarshipPatch.json()).resolves.toMatchObject({ data: { titleEn: 'Translated Scholarship', requirementsEn: 'Requirements', descriptionEn: 'Description', slug: 'translated-scholarship' } })

    const translatedService = await adminRequest('/api/v1/admin/services', 'POST', {
      titleAr: 'خدمة مترجمة', titleEn: 'Translated Service', slug: 'translated-service', summaryAr: 'ملخص', summaryEn: 'Summary', descriptionAr: 'وصف', descriptionEn: 'Description', status: 'DRAFT',
    })
    const translatedServiceBody = await translatedService.json() as { data: { id: string } }
    const servicePatch = await adminRequest(`/api/v1/admin/services/${translatedServiceBody.data.id}`, 'PATCH', { titleAr: 'خدمة مترجمة محدثة' })
    await expect(servicePatch.json()).resolves.toMatchObject({ data: { titleEn: 'Translated Service', summaryEn: 'Summary', descriptionEn: 'Description', slug: 'translated-service' } })

    const translatedArticle = await adminRequest('/api/v1/admin/articles', 'POST', {
      titleAr: 'مقال مترجم', titleEn: 'Translated Article', slug: 'translated-article', summaryAr: 'ملخص', summaryEn: 'Summary',
      bodyAr: [{ type: 'paragraph', text: 'نص' }], bodyEn: [{ type: 'paragraph', text: 'Text' }], status: 'DRAFT',
    })
    const translatedArticleBody = await translatedArticle.json() as { data: { id: string } }
    const articlePatch = await adminRequest(`/api/v1/admin/articles/${translatedArticleBody.data.id}`, 'PATCH', { titleAr: 'مقال مترجم محدث' })
    await expect(articlePatch.json()).resolves.toMatchObject({ data: { titleEn: 'Translated Article', summaryEn: 'Summary', bodyEn: [{ type: 'paragraph', text: 'Text' }], slug: 'translated-article' } })

    const missingOfficialName = await adminRequest('/api/v1/admin/universities', 'POST', {
      nameAr: 'جامعة بلا اسم رسمي', slug: 'university-without-official-name', countryId: translatedCountry.body.data.id, cityAr: 'مدينة', overviewAr: 'نظرة عامة', status: 'DRAFT',
    })
    expect(missingOfficialName.status).toBe(400)
  })

  it('validates request-only deterministic Article SEO mode and updates University featured state safely', async () => {
    const deterministic = await adminRequest('/api/v1/admin/articles', 'POST', {
      titleAr: 'عنوان <strong>مقال</strong>', slug: 'deterministic-article-seo', summaryAr: 'ملخص &nbsp; واضح',
      bodyAr: [{ type: 'paragraph', text: 'نص المقال' }], status: 'DRAFT', seoMode: 'deterministic',
    })
    expect(deterministic.status).toBe(201)
    const deterministicBody = await deterministic.json() as { data: Record<string, unknown> }
    expect(deterministicBody.data).toMatchObject({ seoTitleAr: 'عنوان مقال', seoDescriptionAr: 'ملخص واضح' })
    expect(deterministicBody.data).not.toHaveProperty('seoMode')
    const articleId = String(deterministicBody.data.id)

    const withExplicitSeo = await adminRequest(`/api/v1/admin/articles/${articleId}`, 'PATCH', {
      seoMode: 'deterministic', seoTitleAr: 'لا يجتمعان',
    })
    expect(withExplicitSeo.status).toBe(400)
    await expect(withExplicitSeo.json()).resolves.toMatchObject({ error: { code: 'VALIDATION_ERROR' } })
    expect((await adminRequest(`/api/v1/admin/articles/${articleId}`, 'PATCH', { seoMode: 'automatic' })).status).toBe(400)

    const country = await createCountry({ nameAr: 'بلد اختبار التمييز', slug: 'university-feature-country', introductionAr: 'مقدمة', detailsAr: 'تفاصيل', status: 'DRAFT' })
    const university = await adminRequest('/api/v1/admin/universities', 'POST', {
      nameAr: 'جامعة اختبار التمييز', officialName: 'Featured Test University', slug: 'featured-test-university',
      countryId: country.body.data.id, cityAr: 'مدينة', overviewAr: 'نظرة عامة', status: 'DRAFT',
    })
    const universityBody = await university.json() as { data: { id: string } }
    const featured = await adminRequest(`/api/v1/admin/universities/${universityBody.data.id}`, 'PATCH', { featured: true })
    expect(featured.status).toBe(200)
    await expect(featured.json()).resolves.toMatchObject({ data: { featured: true, featuredAt: expect.any(String) } })
  })

  it('rejects unauthenticated Admin access and accepts both approved roles', async () => {
    const unauthenticated = await app.request('/api/v1/admin/countries')
    expect(unauthenticated.status).toBe(401)
    await expect(unauthenticated.json()).resolves.toMatchObject({
      success: false,
      error: { code: 'AUTHENTICATION_REQUIRED' },
    })

    expect((await adminRequest('/api/v1/admin/countries')).status).toBe(200)
    expect((await adminRequest('/api/v1/admin/countries', 'GET', undefined, 'SUPER_ADMIN')).status).toBe(200)
  })

  it('exposes the complete-set Country reorder route before the dynamic ID route', async () => {
    const rejectedLegacyWrite = await adminRequest('/api/v1/admin/countries', 'POST', { ...countryInput('legacy-display-order'), displayOrder: 1 })
    expect(rejectedLegacyWrite.status).toBe(400)
    const first = await createCountry(countryInput('first-country'))
    const second = await createCountry(countryInput('second-country'))
    expect(first.body.data).not.toHaveProperty('displayOrder')
    const orderedIds = [second.body.data.id, first.body.data.id]

    const unauthenticated = await app.request('/api/v1/admin/countries/order', {
      method: 'PATCH',
      headers: { Origin: ORIGIN, 'Content-Type': 'application/json' },
      body: JSON.stringify({ orderedIds }),
    })
    expect(unauthenticated.status).toBe(401)

    const reordered = await adminRequest('/api/v1/admin/countries/order', 'PATCH', { orderedIds })
    expect(reordered.status).toBe(200)
    await expect(reordered.json()).resolves.toMatchObject({
      success: true,
      data: { items: [
        { id: second.body.data.id, manualOrder: 0 },
        { id: first.body.data.id, manualOrder: 1 },
      ] },
    })
    expect(contentRepository.audit.events).toEqual(expect.arrayContaining([
      expect.objectContaining({
        actorAdminId: ADMIN_ID,
        action: 'content.countries.reordered',
        resourceType: 'COUNTRY',
        resourceId: second.body.data.id,
        metadata: { count: 2 },
      }),
    ]))

    const incomplete = await adminRequest('/api/v1/admin/countries/order', 'PATCH', {
      orderedIds: [first.body.data.id],
    })
    expect(incomplete.status).toBe(409)
    await expect(incomplete.json()).resolves.toMatchObject({ error: { code: 'ORDER_SET_MISMATCH' } })

    const duplicate = await adminRequest('/api/v1/admin/countries/order', 'PATCH', {
      orderedIds: [first.body.data.id, first.body.data.id],
    })
    expect(duplicate.status).toBe(400)
    await expect(duplicate.json()).resolves.toMatchObject({ error: { code: 'VALIDATION_ERROR' } })

    const openApi = await (await app.request('/openapi.json')).json() as {
      paths: Record<string, { patch?: { security?: unknown[]; responses?: Record<string, unknown> } }>
    }
    for (const resource of ['countries', 'universities', 'scholarships', 'services', 'articles']) {
      const operation = openApi.paths[`/api/v1/admin/${resource}/order`]?.patch
      expect(operation?.security).toEqual([{ accessCookie: [] }])
      expect(operation?.responses).toHaveProperty('200')
      expect(operation?.responses).toHaveProperty('409')
    }
  })

  it('separates public read CORS from credentialed Admin CORS and CSRF trust', async () => {
    for (const resource of ['countries', 'universities', 'scholarships', 'services', 'articles']) {
      const response = await app.request(`/api/v1/${resource}`, {
        headers: { Origin: PUBLIC_ORIGIN },
      })
      expect(response.status).toBe(200)
      expect(response.headers.get('access-control-allow-origin')).toBe(PUBLIC_ORIGIN)
      expect(response.headers.get('access-control-allow-credentials')).toBeNull()
    }

    const readPreflight = await app.request('/api/v1/countries', {
      method: 'OPTIONS',
      headers: {
        Origin: PUBLIC_ORIGIN,
        'Access-Control-Request-Method': 'GET',
      },
    })
    expect(readPreflight.status).toBe(204)
    expect(readPreflight.headers.get('access-control-allow-origin')).toBe(PUBLIC_ORIGIN)
    expect(readPreflight.headers.get('access-control-allow-methods')).toContain('GET')
    expect(readPreflight.headers.get('access-control-allow-methods')).not.toContain('POST')
    expect(readPreflight.headers.get('access-control-allow-credentials')).toBeNull()

    const publicMutation = await app.request('/api/v1/countries', {
      method: 'POST',
      headers: {
        Origin: PUBLIC_ORIGIN,
        'Content-Type': 'application/json',
      },
      body: '{}',
    })
    expect(publicMutation.status).toBe(404)
    expect(publicMutation.headers.get('access-control-allow-origin')).toBeNull()

    const untrustedPublicRead = await app.request('/api/v1/countries', {
      headers: { Origin: 'https://untrusted.invalid' },
    })
    expect(untrustedPublicRead.status).toBe(200)
    expect(untrustedPublicRead.headers.get('access-control-allow-origin')).toBeNull()

    const adminRead = await adminRequest('/api/v1/admin/countries')
    expect(adminRead.status).toBe(200)
    expect(adminRead.headers.get('access-control-allow-origin')).toBe(ORIGIN)
    expect(adminRead.headers.get('access-control-allow-credentials')).toBe('true')

    const publicOriginAdminMutation = await app.request('/api/v1/admin/countries', {
      method: 'POST',
      headers: {
        Origin: PUBLIC_ORIGIN,
        Cookie: `${ACCESS_COOKIE_NAME}=${adminToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(countryInput()),
    })
    expect(publicOriginAdminMutation.status).toBe(403)
    expect(publicOriginAdminMutation.headers.get('access-control-allow-origin')).toBeNull()
    await expect(publicOriginAdminMutation.json()).resolves.toMatchObject({
      success: false,
      error: { code: 'CSRF_VALIDATION_FAILED' },
    })
  })

  it('creates drafts, publishes them, preserves publication time and published slugs, and supports unpublish/archive', async () => {
    const created = await createCountry()
    expect(created.response.status).toBe(201)
    expect(created.body.data.publishedAt).toBeNull()

    expect((await app.request('/api/v1/countries/germany')).status).toBe(404)
    expect((await adminRequest(`/api/v1/admin/countries/${created.body.data.id}`)).status).toBe(200)

    const published = await adminRequest(
      `/api/v1/admin/countries/${created.body.data.id}`,
      'PATCH',
      { status: 'PUBLISHED' },
    )
    const publishedBody = await published.json() as { data: { publishedAt: string } }
    expect(published.status).toBe(200)
    expect(publishedBody.data.publishedAt).toBe(FIXED_NOW.toISOString())
    const publicCountry = await app.request('/api/v1/countries/germany')
    expect(publicCountry.status).toBe(200)
    expect(publicCountry.headers.get('X-Request-Id')).toBeTruthy()
    const publicCountryBody = await publicCountry.json() as { data: Record<string, unknown> }
    expect(publicCountryBody.data).not.toHaveProperty('status')
    expect(publicCountryBody.data).not.toHaveProperty('createdAt')
    expect(publicCountryBody.data).not.toHaveProperty('updatedAt')

    const renamed = await adminRequest(
      `/api/v1/admin/countries/${created.body.data.id}`,
      'PATCH',
      { slug: 'renamed-germany' },
    )
    expect(renamed.status).toBe(409)
    await expect(renamed.json()).resolves.toMatchObject({ error: { code: 'PUBLISHED_SLUG_IMMUTABLE' } })

    const unpublished = await adminRequest(
      `/api/v1/admin/countries/${created.body.data.id}`,
      'PATCH',
      { status: 'DRAFT' },
    )
    expect((await unpublished.json() as { data: { publishedAt: string } }).data.publishedAt).toBe(FIXED_NOW.toISOString())
    expect((await app.request('/api/v1/countries/germany')).status).toBe(404)

    expect((await adminRequest(
      `/api/v1/admin/countries/${created.body.data.id}`,
      'PATCH',
      { status: 'ARCHIVED' },
    )).status).toBe(200)
    expect((await app.request('/api/v1/countries/germany')).status).toBe(404)
    const archived = await adminRequest('/api/v1/admin/countries?status=ARCHIVED')
    await expect(archived.json()).resolves.toMatchObject({ data: { pagination: { total: 1 } } })
  })

  it('requires at least one Country publication image field and uses stored draft fields on publication', async () => {
    const base = { nameAr: 'بلد نشر', introductionAr: 'مقدمة', detailsAr: 'تفاصيل' }
    const draftWithoutImages = await adminRequest('/api/v1/admin/countries', 'POST', { ...base, slug: 'country-draft-without-images', status: 'DRAFT' })
    expect(draftWithoutImages.status).toBe(201)

    const neither = await adminRequest('/api/v1/admin/countries', 'POST', { ...base, slug: 'country-published-without-images', status: 'PUBLISHED' })
    expect(neither.status).toBe(400)
    const neitherBody = await neither.json() as { error: { code: string; message: string; details: { fields: Record<string, string[]> } } }
    expect(neitherBody.error.code).toBe('PUBLICATION_REQUIREMENTS_NOT_MET')
    expect(neitherBody.error.message).toContain('at least')
    expect(Object.keys(neitherBody.error.details.fields).sort()).toEqual(['imageAltAr', 'imageUrl'])

    const cases = [
      { slug: 'country-published-image-only', imageUrl: 'https://example.invalid/country.webp' },
      { slug: 'country-published-alt-only', imageAltAr: 'وصف عربي للصورة' },
      { slug: 'country-published-with-both', imageUrl: 'https://example.invalid/country.webp', imageAltAr: 'وصف عربي للصورة' },
    ] as const
    for (const input of cases) {
      const response = await adminRequest('/api/v1/admin/countries', 'POST', { ...base, ...input, status: 'PUBLISHED' })
      expect(response.status).toBe(201)
    }

    const storedDraft = await adminRequest('/api/v1/admin/countries', 'POST', {
      ...base, slug: 'country-draft-stored-alt', imageAltAr: 'وصف عربي محفوظ', status: 'DRAFT',
    })
    expect(storedDraft.status).toBe(201)
    const storedDraftId = (await storedDraft.json() as { data: { id: string } }).data.id
    await expect(adminRequest(`/api/v1/admin/countries/${storedDraftId}`, 'PATCH', { status: 'PUBLISHED' })).resolves.toMatchObject({ status: 200 })
  })

  it('applies the image-or-Arabic-alt publication matrix consistently to every top-level resource', async () => {
    const parent = await contentService.create('countries', {
      ...countryInput('publication-matrix-parent'), status: 'PUBLISHED',
    }, ADMIN_ID)
    const media = [
      {},
      { imageUrl: 'https://example.invalid/publication-matrix.webp' },
      { imageAltAr: 'وصف عربي للصورة' },
      { imageUrl: 'https://example.invalid/publication-matrix.webp', imageAltAr: 'وصف عربي للصورة' },
    ] as const
    const inputFor = (resource: 'countries' | 'universities' | 'scholarships' | 'services' | 'articles', slug: string, status: 'DRAFT' | 'PUBLISHED', fields: Record<string, string>) => {
      const imageFields = resource === 'articles'
        ? Object.fromEntries(Object.entries(fields).map(([key, value]) => [key === 'imageUrl' ? 'coverImageUrl' : 'coverImageAltAr', value]))
        : fields
      switch (resource) {
        case 'countries': return { nameAr: `بلد ${slug}`, slug, introductionAr: 'مقدمة', detailsAr: 'تفاصيل', status, ...imageFields }
        case 'universities': return { nameAr: `جامعة ${slug}`, officialName: `University ${slug}`, slug, countryId: parent.id, cityAr: 'مدينة', overviewAr: 'نظرة عامة', summaryAr: 'ملخص الجامعة', status, ...imageFields }
        case 'scholarships': return { titleAr: `منحة ${slug}`, slug, studyLevel: 'BACHELORS', fundingType: 'FULL', summaryAr: 'ملخص المنحة', requirementsAr: 'متطلبات', descriptionAr: 'وصف', status, ...imageFields }
        case 'services': return { titleAr: `خدمة ${slug}`, slug, summaryAr: 'ملخص', descriptionAr: 'وصف', status, ...imageFields }
        case 'articles': return { titleAr: `مقال ${slug}`, slug, summaryAr: 'ملخص', bodyAr: [{ type: 'paragraph', text: 'نص' }], status, ...imageFields }
      }
    }
    for (const resource of ['countries', 'universities', 'scholarships', 'services', 'articles'] as const) {
      for (const [index, fields] of media.entries()) {
        const suffix = `${resource}-publication-matrix-${index}`
        await expect(contentService.create(resource, inputFor(resource, `${suffix}-draft`, 'DRAFT', fields), ADMIN_ID)).resolves.toMatchObject({ status: 'DRAFT' })
        const direct = contentService.create(resource, inputFor(resource, `${suffix}-direct`, 'PUBLISHED', fields), ADMIN_ID)
        if (index === 0) await expect(direct).rejects.toMatchObject({ code: 'PUBLICATION_REQUIREMENTS_NOT_MET' })
        else await expect(direct).resolves.toMatchObject({ status: 'PUBLISHED' })
        const persisted = await contentService.create(resource, inputFor(resource, `${suffix}-patch`, 'DRAFT', fields), ADMIN_ID)
        const transition = contentService.update(resource, persisted.id, { status: 'PUBLISHED' }, ADMIN_ID)
        if (index === 0) await expect(transition).rejects.toMatchObject({ code: 'PUBLICATION_REQUIREMENTS_NOT_MET' })
        else await expect(transition).resolves.toMatchObject({ status: 'PUBLISHED' })
      }
    }
  })

  it('does not inject create-only defaults into any top-level content PATCH schema', () => {
    const imageOnlyPayloads = {
      countries: { imageUrl: 'https://example.invalid/country-patch.webp' },
      universities: { imageUrl: 'https://example.invalid/university-patch.webp' },
      scholarships: { imageUrl: 'https://example.invalid/scholarship-patch.webp' },
      services: { imageUrl: 'https://example.invalid/service-patch.webp' },
      articles: { coverImageUrl: 'https://example.invalid/article-patch.webp' },
    } as const

    for (const resource of Object.keys(imageOnlyPayloads) as Array<keyof typeof imageOnlyPayloads>) {
      const parsed = contentPatchSchemas[resource].parse(imageOnlyPayloads[resource])
      expect(parsed).not.toHaveProperty('status')
      expect(parsed).not.toHaveProperty('featured')
      if (resource === 'scholarships') expect(parsed).not.toHaveProperty('applicationStatus')
    }
  })

  it('accepts explicit null only for documented content image and logo PATCH fields', () => {
    const nullableUrlFields = {
      countries: ['imageUrl', 'overviewImageUrl'],
      universities: ['imageUrl', 'logoUrl'],
      scholarships: ['imageUrl'],
      services: ['imageUrl'],
      articles: ['coverImageUrl'],
    } as const

    for (const [resource, fields] of Object.entries(nullableUrlFields) as Array<[keyof typeof nullableUrlFields, readonly string[]]>) {
      for (const field of fields) {
        expect(contentPatchSchemas[resource].safeParse({ [field]: null }).success).toBe(true)
        expect(contentPatchSchemas[resource].safeParse({ [field]: 'https://example.invalid/replacement.webp' }).success).toBe(true)
        expect(contentPatchSchemas[resource].safeParse({ [field]: '' }).success).toBe(false)
        expect(contentPatchSchemas[resource].safeParse({ [field]: 'not-a-url' }).success).toBe(false)
      }
    }
  })

  it('clears only explicitly nullable image references and preserves alternative text, sibling media, and public responses', async () => {
    const country = await contentService.create('countries', {
      ...countryInput('nullable-media-country'),
      imageUrl: 'https://example.invalid/country-primary.webp', imageAltAr: 'بديل البلد',
      overviewImageUrl: 'https://example.invalid/country-overview.webp', overviewImageAltAr: 'بديل المقدمة', status: 'PUBLISHED',
    }, ADMIN_ID)
    const university = await contentService.create('universities', {
      nameAr: 'جامعة صور قابلة للمسح', officialName: 'Nullable Media University', slug: 'nullable-media-university', countryId: country.id,
      cityAr: 'مدينة', overviewAr: 'نظرة عامة', summaryAr: 'ملخص', imageUrl: 'https://example.invalid/university-primary.webp', imageAltAr: 'بديل الجامعة',
      logoUrl: 'https://example.invalid/university-logo.webp', logoAltAr: 'بديل الشعار', status: 'PUBLISHED',
    }, ADMIN_ID)
    const scholarship = await contentService.create('scholarships', {
      titleAr: 'منحة صور قابلة للمسح', slug: 'nullable-media-scholarship', studyLevel: 'BACHELORS', fundingType: 'FULL', summaryAr: 'ملخص',
      requirementsAr: 'متطلبات', descriptionAr: 'وصف', imageUrl: 'https://example.invalid/scholarship-primary.webp', imageAltAr: 'بديل المنحة', status: 'PUBLISHED',
    }, ADMIN_ID)
    const service = await contentService.create('services', {
      titleAr: 'خدمة صور قابلة للمسح', slug: 'nullable-media-service', summaryAr: 'ملخص', descriptionAr: 'وصف',
      imageUrl: 'https://example.invalid/service-primary.webp', imageAltAr: 'بديل الخدمة', status: 'PUBLISHED',
    }, ADMIN_ID)
    const article = await contentService.create('articles', {
      titleAr: 'مقال صور قابلة للمسح', slug: 'nullable-media-article', summaryAr: 'ملخص', bodyAr: [{ type: 'paragraph', text: 'نص المقال' }],
      coverImageUrl: 'https://example.invalid/article-cover.webp', coverImageAltAr: 'بديل الغلاف', status: 'PUBLISHED',
    }, ADMIN_ID)

    const targets = [
      ['countries', country, 'imageUrl', 'imageAltAr', 'overviewImageUrl'],
      ['countries', country, 'overviewImageUrl', 'overviewImageAltAr', 'imageUrl'],
      ['universities', university, 'imageUrl', 'imageAltAr', 'logoUrl'],
      ['universities', university, 'logoUrl', 'logoAltAr', 'imageUrl'],
      ['scholarships', scholarship, 'imageUrl', 'imageAltAr', undefined],
      ['services', service, 'imageUrl', 'imageAltAr', undefined],
      ['articles', article, 'coverImageUrl', 'coverImageAltAr', undefined],
    ] as const

    for (const [resource, record, field, altField, siblingField] of targets) {
      const before = await adminRequest(`/api/v1/admin/${resource}/${record.id}`)
      expect(before.status).toBe(200)
      const beforeBody = await before.json() as { data: Record<string, unknown> }
      const cleared = await adminRequest(`/api/v1/admin/${resource}/${record.id}`, 'PATCH', { [field]: null })
      expect(cleared.status).toBe(200)
      const clearedBody = await cleared.json() as { data: Record<string, unknown> }
      expect(clearedBody.data[field]).toBeNull()
      expect(clearedBody.data[altField]).toBe(beforeBody.data[altField])
      if (siblingField) expect(clearedBody.data[siblingField]).toBe(beforeBody.data[siblingField])

      const publicResponse = await app.request(`/api/v1/${resource}/${record.slug}`)
      expect(publicResponse.status).toBe(200)
      await expect(publicResponse.json()).resolves.toMatchObject({ data: { [field]: null, [altField]: beforeBody.data[altField] } })

      const replacement = `https://example.invalid/${resource}-${field}-replacement.webp`
      const replaced = await adminRequest(`/api/v1/admin/${resource}/${record.id}`, 'PATCH', { [field]: replacement })
      expect(replaced.status).toBe(200)
      await expect(replaced.json()).resolves.toMatchObject({ data: { [field]: replacement, [altField]: beforeBody.data[altField] } })
      const omitted = await adminRequest(`/api/v1/admin/${resource}/${record.id}`, 'PATCH', { featured: true })
      expect(omitted.status).toBe(200)
      await expect(omitted.json()).resolves.toMatchObject({ data: { [field]: replacement, [altField]: beforeBody.data[altField] } })
    }
  })

  it('uses final merged primary media values for draft clearing and publication transitions', async () => {
    const parent = await contentService.create('countries', { ...countryInput('nullable-media-publication-parent'), status: 'PUBLISHED' }, ADMIN_ID)
    const inputFor = (resource: 'countries' | 'universities' | 'scholarships' | 'services' | 'articles', slug: string, media: Record<string, string>) => {
      const fields = resource === 'articles'
        ? Object.fromEntries(Object.entries(media).map(([key, value]) => [key === 'imageUrl' ? 'coverImageUrl' : 'coverImageAltAr', value]))
        : media
      switch (resource) {
        case 'countries': return { nameAr: `بلد ${slug}`, slug, introductionAr: 'مقدمة', detailsAr: 'تفاصيل', status: 'DRAFT' as const, ...fields }
        case 'universities': return { nameAr: `جامعة ${slug}`, officialName: `University ${slug}`, slug, countryId: parent.id, cityAr: 'مدينة', overviewAr: 'نظرة عامة', summaryAr: 'ملخص', status: 'DRAFT' as const, ...fields }
        case 'scholarships': return { titleAr: `منحة ${slug}`, slug, studyLevel: 'BACHELORS', fundingType: 'FULL', summaryAr: 'ملخص', requirementsAr: 'متطلبات', descriptionAr: 'وصف', status: 'DRAFT' as const, ...fields }
        case 'services': return { titleAr: `خدمة ${slug}`, slug, summaryAr: 'ملخص', descriptionAr: 'وصف', status: 'DRAFT' as const, ...fields }
        case 'articles': return { titleAr: `مقال ${slug}`, slug, summaryAr: 'ملخص', bodyAr: [{ type: 'paragraph', text: 'نص' }], status: 'DRAFT' as const, ...fields }
      }
    }
    for (const resource of ['countries', 'universities', 'scholarships', 'services', 'articles'] as const) {
      const primary = resource === 'articles' ? 'coverImageUrl' : 'imageUrl'
      const alternative = resource === 'articles' ? 'coverImageAltAr' : 'imageAltAr'
      const withAlt = await contentService.create(resource, inputFor(resource, `nullable-media-alt-${resource}`, { imageUrl: 'https://example.invalid/primary.webp', imageAltAr: 'بديل عربي' }), ADMIN_ID)
      await expect(contentService.update(resource, withAlt.id, { [primary]: null, status: 'PUBLISHED' }, ADMIN_ID)).resolves.toMatchObject({ status: 'PUBLISHED', [primary]: null, [alternative]: 'بديل عربي' })

      const withoutAlt = await contentService.create(resource, inputFor(resource, `nullable-media-missing-${resource}`, { imageUrl: 'https://example.invalid/primary.webp' }), ADMIN_ID)
      await expect(contentService.update(resource, withoutAlt.id, { [primary]: null }, ADMIN_ID)).resolves.toMatchObject({ status: 'DRAFT', [primary]: null })
      await expect(contentService.update(resource, withoutAlt.id, { status: 'PUBLISHED' }, ADMIN_ID)).rejects.toMatchObject({ code: 'PUBLICATION_REQUIREMENTS_NOT_MET' })
    }
  })

  it('preserves PUBLISHED state and first publication time for image-only PATCHes on every top-level content resource', async () => {
    const country = await contentService.create('countries', {
      ...countryInput('status-preservation-country'), status: 'PUBLISHED',
    }, ADMIN_ID)
    const university = await contentService.create('universities', {
      nameAr: 'جامعة حفظ الحالة', officialName: 'Status Preservation University', slug: 'status-preservation-university',
      countryId: country.id, cityAr: 'مدينة', overviewAr: 'نظرة عامة', summaryAr: 'ملخص', imageAltAr: 'صورة الجامعة', status: 'PUBLISHED',
    }, ADMIN_ID)
    const scholarship = await contentService.create('scholarships', {
      titleAr: 'منحة حفظ الحالة', slug: 'status-preservation-scholarship', countryId: country.id, universityId: university.id,
      studyLevel: 'MASTERS', fundingType: 'FULL', summaryAr: 'ملخص', requirementsAr: 'متطلبات', descriptionAr: 'وصف',
      officialSourceUrl: 'https://example.invalid/status-preservation', imageAltAr: 'صورة المنحة', status: 'PUBLISHED',
    }, ADMIN_ID)
    const service = await contentService.create('services', {
      titleAr: 'خدمة حفظ الحالة', slug: 'status-preservation-service', summaryAr: 'ملخص', descriptionAr: 'وصف', imageAltAr: 'صورة الخدمة', status: 'PUBLISHED',
    }, ADMIN_ID)
    const article = await contentService.create('articles', {
      titleAr: 'مقال حفظ الحالة', slug: 'status-preservation-article', summaryAr: 'ملخص',
      bodyAr: [{ type: 'paragraph', text: 'نص' }], coverImageAltAr: 'صورة المقال', status: 'PUBLISHED',
    }, ADMIN_ID)
    clock = new Date(FIXED_NOW.getTime() + 60_000)
    const targets = [
      ['countries', country.id, { imageUrl: 'https://example.invalid/country-updated.webp' }],
      ['universities', university.id, { imageUrl: 'https://example.invalid/university-updated.webp' }],
      ['scholarships', scholarship.id, { imageUrl: 'https://example.invalid/scholarship-updated.webp' }],
      ['services', service.id, { imageUrl: 'https://example.invalid/service-updated.webp' }],
      ['articles', article.id, { coverImageUrl: 'https://example.invalid/article-updated.webp' }],
    ] as const

    for (const [resource, id, body] of targets) {
      const response = await adminRequest(`/api/v1/admin/${resource}/${id}`, 'PATCH', body)
      expect(response.status).toBe(200)
      await expect(response.json()).resolves.toMatchObject({
        success: true,
        data: { status: 'PUBLISHED', publishedAt: FIXED_NOW.toISOString() },
      })
    }
  })

  it('preserves omitted status during text and relationship PATCHes while explicit transitions still work', async () => {
    const country = await contentService.create('countries', {
      ...countryInput('status-preservation-relationships'), status: 'PUBLISHED',
    }, ADMIN_ID)
    const scholarship = await contentService.create('scholarships', {
      titleAr: 'منحة روابط الحالة', slug: 'status-preservation-link-scholarship', countryId: country.id,
      studyLevel: 'MASTERS', fundingType: 'FULL', summaryAr: 'ملخص', requirementsAr: 'متطلبات', descriptionAr: 'وصف',
      officialSourceUrl: 'https://example.invalid/status-preservation-link', imageAltAr: 'صورة المنحة', status: 'PUBLISHED',
    }, ADMIN_ID)
    const article = await contentService.create('articles', {
      titleAr: 'مقال روابط الحالة', slug: 'status-preservation-links-article', summaryAr: 'ملخص',
      bodyAr: [{ type: 'paragraph', text: 'نص' }], coverImageAltAr: 'صورة المقال', status: 'PUBLISHED',
    }, ADMIN_ID)
    const publishedService = await contentService.create('services', {
      titleAr: 'خدمة منشورة للحالة', slug: 'status-preservation-published-service', summaryAr: 'ملخص', descriptionAr: 'وصف', imageAltAr: 'صورة الخدمة', status: 'PUBLISHED',
    }, ADMIN_ID)
    const draftService = await contentService.create('services', {
      titleAr: 'خدمة مسودة الحالة', slug: 'status-preservation-draft-service', summaryAr: 'ملخص', descriptionAr: 'وصف', imageAltAr: 'صورة الخدمة', status: 'DRAFT',
    }, ADMIN_ID)
    const archivedService = await contentService.create('services', {
      titleAr: 'خدمة مؤرشفة الحالة', slug: 'status-preservation-archived-service', summaryAr: 'ملخص', descriptionAr: 'وصف', status: 'ARCHIVED',
    }, ADMIN_ID)
    clock = new Date(FIXED_NOW.getTime() + 60_000)

    const relationshipUpdate = await adminRequest(`/api/v1/admin/articles/${article.id}`, 'PATCH', { scholarshipIds: [scholarship.id] })
    expect(relationshipUpdate.status).toBe(200)
    await expect(relationshipUpdate.json()).resolves.toMatchObject({ data: { status: 'PUBLISHED', publishedAt: FIXED_NOW.toISOString(), scholarshipIds: [scholarship.id] } })
    const textUpdate = await adminRequest(`/api/v1/admin/services/${publishedService.id}`, 'PATCH', { descriptionAr: 'وصف منشور محدّث' })
    await expect(textUpdate.json()).resolves.toMatchObject({ data: { status: 'PUBLISHED', publishedAt: FIXED_NOW.toISOString() } })
    const draftUpdate = await adminRequest(`/api/v1/admin/services/${draftService.id}`, 'PATCH', { descriptionAr: 'وصف محدّث' })
    await expect(draftUpdate.json()).resolves.toMatchObject({ data: { status: 'DRAFT', publishedAt: null } })
    const archivedUpdate = await adminRequest(`/api/v1/admin/services/${archivedService.id}`, 'PATCH', { descriptionAr: 'وصف مؤرشف محدّث' })
    await expect(archivedUpdate.json()).resolves.toMatchObject({ data: { status: 'ARCHIVED', publishedAt: null } })
    const transition = await adminRequest(`/api/v1/admin/services/${draftService.id}`, 'PATCH', { status: 'PUBLISHED' })
    await expect(transition.json()).resolves.toMatchObject({ data: { status: 'PUBLISHED', publishedAt: clock.toISOString() } })
  })

  it('returns actionable validation, duplicate-slug, invalid-UUID, and unknown-ID errors', async () => {
    const invalid = await adminRequest('/api/v1/admin/countries', 'POST', { slug: 'Invalid Slug' })
    expect(invalid.status).toBe(400)
    await expect(invalid.json()).resolves.toMatchObject({
      error: { code: 'VALIDATION_ERROR', details: { fields: { nameAr: expect.any(Array) } } },
    })

    await createCountry()
    const duplicate = await adminRequest('/api/v1/admin/countries', 'POST', countryInput())
    expect(duplicate.status).toBe(409)
    await expect(duplicate.json()).resolves.toMatchObject({ error: { code: 'SLUG_CONFLICT' } })

    expect((await adminRequest('/api/v1/admin/countries/not-a-uuid')).status).toBe(400)
    expect((await adminRequest('/api/v1/admin/countries/22222222-2222-4222-8222-222222222222')).status).toBe(404)
  })

  it('requires a valid Country for universities and retrieves related content', async () => {
    const invalid = await adminRequest('/api/v1/admin/universities', 'POST', {
      nameAr: 'جامعة', officialName: 'University', slug: 'university',
      countryId: '22222222-2222-4222-8222-222222222222', cityAr: 'مدينة', overviewAr: 'نظرة عامة',
    })
    expect(invalid.status).toBe(400)
    await expect(invalid.json()).resolves.toMatchObject({ error: { code: 'RELATIONSHIP_INVALID' } })

    const country = await createCountry({ ...countryInput(), status: 'PUBLISHED' })
    const university = await adminRequest('/api/v1/admin/universities', 'POST', {
      nameAr: 'جامعة برلين', officialName: 'Berlin University', slug: 'berlin-university',
      countryId: country.body.data.id, cityAr: 'برلين', overviewAr: 'نظرة عامة', summaryAr: 'ملخص الجامعة', imageAltAr: 'صورة الجامعة', status: 'PUBLISHED',
    })
    expect(university.status).toBe(201)
    const publicResponse = await app.request('/api/v1/universities/berlin-university')
    expect(publicResponse.status).toBe(200)
    await expect(publicResponse.json()).resolves.toMatchObject({ data: { countryId: country.body.data.id } })
  })

  it('requires a non-empty summary only when Scholarships and Universities enter publication', async () => {
    const country = await createCountry({ ...countryInput('summary-policy-country'), status: 'PUBLISHED' })
    const universityDraft = await adminRequest('/api/v1/admin/universities', 'POST', {
      nameAr: 'جامعة مسودة الملخص', officialName: 'Summary Draft University', slug: 'summary-draft-university',
      countryId: country.body.data.id, cityAr: 'مدينة', overviewAr: 'نظرة عامة', status: 'DRAFT',
    })
    expect(universityDraft.status).toBe(201)
    const universityId = (await universityDraft.json() as { data: { id: string } }).data.id
    const universityMissingSummary = await adminRequest(`/api/v1/admin/universities/${universityId}`, 'PATCH', { status: 'PUBLISHED' })
    expect(universityMissingSummary.status).toBe(400)
    await expect(universityMissingSummary.json()).resolves.toMatchObject({
      error: { code: 'PUBLICATION_REQUIREMENTS_NOT_MET', details: { fields: { summaryAr: expect.any(Array) } } },
    })
    expect((await adminRequest(`/api/v1/admin/universities/${universityId}`, 'PATCH', { summaryAr: 'ملخص الجامعة', imageAltAr: 'صورة الجامعة', status: 'PUBLISHED' })).status).toBe(200)

    const scholarshipDraft = await adminRequest('/api/v1/admin/scholarships', 'POST', {
      titleAr: 'منحة مسودة الملخص', slug: 'summary-draft-scholarship', studyLevel: 'BACHELORS', fundingType: 'FULL',
      requirementsAr: 'متطلبات', descriptionAr: 'وصف', officialSourceUrl: 'https://example.invalid/summary-draft', status: 'DRAFT',
    })
    expect(scholarshipDraft.status).toBe(201)
    const scholarshipId = (await scholarshipDraft.json() as { data: { id: string } }).data.id
    expect((await adminRequest(`/api/v1/admin/scholarships/${scholarshipId}`, 'PATCH', { status: 'PUBLISHED' })).status).toBe(400)
    expect((await adminRequest(`/api/v1/admin/scholarships/${scholarshipId}`, 'PATCH', { summaryAr: 'ملخص المنحة', imageAltAr: 'صورة المنحة', status: 'PUBLISHED' })).status).toBe(200)

    const directPublishedUniversity = await adminRequest('/api/v1/admin/universities', 'POST', {
      nameAr: 'جامعة دون ملخص', officialName: 'No Summary University', slug: 'no-summary-university',
      countryId: country.body.data.id, cityAr: 'مدينة', overviewAr: 'نظرة عامة', status: 'PUBLISHED',
    })
    expect(directPublishedUniversity.status).toBe(400)
    await expect(directPublishedUniversity.json()).resolves.toMatchObject({
      error: { code: 'PUBLICATION_REQUIREMENTS_NOT_MET', details: { fields: { summaryAr: expect.any(Array) } } },
    })
    const directPublishedScholarship = await adminRequest('/api/v1/admin/scholarships', 'POST', {
      titleAr: 'منحة دون ملخص', slug: 'no-summary-scholarship', studyLevel: 'BACHELORS', fundingType: 'FULL',
      requirementsAr: 'متطلبات', descriptionAr: 'وصف', officialSourceUrl: 'https://example.invalid/no-summary', status: 'PUBLISHED',
    })
    expect(directPublishedScholarship.status).toBe(400)
    await expect(directPublishedScholarship.json()).resolves.toMatchObject({
      error: { code: 'PUBLICATION_REQUIREMENTS_NOT_MET', details: { fields: { summaryAr: expect.any(Array) } } },
    })
    const whitespaceSummary = await adminRequest('/api/v1/admin/scholarships', 'POST', {
      titleAr: 'منحة ملخص فارغ', slug: 'whitespace-summary-scholarship', studyLevel: 'BACHELORS', fundingType: 'FULL',
      summaryAr: '   ', requirementsAr: 'متطلبات', descriptionAr: 'وصف', officialSourceUrl: 'https://example.invalid/whitespace-summary', status: 'PUBLISHED',
    })
    expect(whitespaceSummary.status).toBe(400)
    await expect(whitespaceSummary.json()).resolves.toMatchObject({
      error: { code: 'PUBLICATION_REQUIREMENTS_NOT_MET', details: { fields: { summaryAr: expect.any(Array) } } },
    })

    const legacyPublished = await contentRepository.create('universities', {
      nameAr: 'جامعة قديمة', officialName: 'Legacy University', slug: 'legacy-summary-university',
      countryId: country.body.data.id, cityAr: 'مدينة', overviewAr: 'نظرة عامة', status: 'PUBLISHED', publishedAt: FIXED_NOW,
    }, { actorAdminId: ADMIN_ID, action: 'test.legacy.created', resourceType: 'UNIVERSITY', metadata: {} })
    expect((await adminRequest(`/api/v1/admin/universities/${legacyPublished.id}`, 'PATCH', { officialWebsite: 'https://example.invalid/legacy' })).status).toBe(200)
  })

  it('supports assigned ISO country codes, independent University logos, and public relationship summaries', async () => {
    const country = await createCountry({ ...countryInput(), countryCode: 'de', status: 'PUBLISHED' })
    const university = await adminRequest('/api/v1/admin/universities', 'POST', {
      nameAr: 'جامعة برلين', officialName: 'Berlin University', slug: 'berlin-logo-university', countryId: country.body.data.id,
      cityAr: 'برلين', overviewAr: 'نظرة عامة', summaryAr: 'ملخص الجامعة', logoUrl: 'https://example.invalid/logo.webp', logoAltAr: 'شعار الجامعة', imageAltAr: 'صورة الجامعة', status: 'PUBLISHED',
    })
    expect(university.status).toBe(201)
    await expect((await app.request('/api/v1/universities/berlin-logo-university')).json()).resolves.toMatchObject({ data: { logoUrl: 'https://example.invalid/logo.webp', country: { countryCode: 'DE' } } })
    expect((await adminRequest('/api/v1/admin/countries', 'POST', { ...countryInput('invalid-code'), countryCode: 'ZZ' })).status).toBe(400)
  })

  it('enforces scholarship publication source and relationship consistency', async () => {
    const firstCountry = await createCountry({ ...countryInput('germany'), status: 'PUBLISHED' })
    const secondCountry = await createCountry({ ...countryInput('france'), nameAr: 'فرنسا', status: 'PUBLISHED' })
    const universityResponse = await adminRequest('/api/v1/admin/universities', 'POST', {
      nameAr: 'جامعة برلين', officialName: 'Berlin University', slug: 'berlin-university',
      countryId: firstCountry.body.data.id, cityAr: 'برلين', overviewAr: 'نظرة عامة', summaryAr: 'ملخص الجامعة', imageAltAr: 'صورة الجامعة', status: 'PUBLISHED',
    })
    const university = await universityResponse.json() as { data: { id: string } }
    const base = {
      titleAr: 'منحة', slug: 'scholarship', studyLevel: 'MASTERS', fundingType: 'FULL',
      requirementsAr: 'المتطلبات', descriptionAr: 'الوصف', countryId: firstCountry.body.data.id,
      universityId: university.data.id, imageUrl: 'https://res.cloudinary.com/example/image/upload/scholarship.webp',
      imageAltAr: 'صورة المنحة',
    }

    const noSource = await adminRequest('/api/v1/admin/scholarships', 'POST', { ...base, status: 'PUBLISHED' })
    expect(noSource.status).toBe(400)
    await expect(noSource.json()).resolves.toMatchObject({ error: { code: 'PUBLICATION_REQUIREMENTS_NOT_MET' } })

    const inconsistent = await adminRequest('/api/v1/admin/scholarships', 'POST', {
      ...base, countryId: secondCountry.body.data.id,
    })
    expect(inconsistent.status).toBe(400)
    await expect(inconsistent.json()).resolves.toMatchObject({ error: { code: 'RELATIONSHIP_INVALID' } })

    const created = await adminRequest('/api/v1/admin/scholarships', 'POST', {
      ...base,
      slug: 'scholarship-with-image',
    })
    expect(created.status).toBe(201)
    await expect(created.json()).resolves.toMatchObject({
      data: {
        imageUrl: base.imageUrl,
        imageAltAr: base.imageAltAr,
      },
    })
  })

  it('keeps Scholarship source URLs optional across publication and validates supplied source values', async () => {
    const publishedWithoutSource = await adminRequest('/api/v1/admin/scholarships', 'POST', {
      titleAr: 'منحة منشورة بلا مصدر', slug: 'scholarship-published-without-source', studyLevel: 'BACHELORS', fundingType: 'FULL',
      summaryAr: 'ملخص المنحة', requirementsAr: 'المتطلبات', descriptionAr: 'الوصف', imageAltAr: 'صورة المنحة', status: 'PUBLISHED',
    })
    expect(publishedWithoutSource.status).toBe(201)
    await expect(publishedWithoutSource.json()).resolves.toMatchObject({
      data: { status: 'PUBLISHED' },
    })

    const draftWithoutSource = await adminRequest('/api/v1/admin/scholarships', 'POST', {
      titleAr: 'منحة بلا مصدر', slug: 'scholarship-draft-without-source', studyLevel: 'BACHELORS', fundingType: 'FULL',
      summaryAr: 'ملخص المنحة', requirementsAr: 'المتطلبات', descriptionAr: 'الوصف', imageAltAr: 'صورة المنحة', status: 'DRAFT',
    })
    expect(draftWithoutSource.status).toBe(201)
    const draftWithoutSourceId = (await draftWithoutSource.json() as { data: { id: string } }).data.id
    const publishWithoutStoredSource = await adminRequest(`/api/v1/admin/scholarships/${draftWithoutSourceId}`, 'PATCH', { status: 'PUBLISHED' })
    expect(publishWithoutStoredSource.status).toBe(200)
    await expect(publishWithoutStoredSource.json()).resolves.toMatchObject({
      data: { status: 'PUBLISHED' },
    })

    const draftWithSource = await adminRequest('/api/v1/admin/scholarships', 'POST', {
      titleAr: 'منحة بمصدر', slug: 'scholarship-draft-with-source', studyLevel: 'BACHELORS', fundingType: 'FULL',
      summaryAr: 'ملخص المنحة', requirementsAr: 'المتطلبات', descriptionAr: 'الوصف',
      officialSourceUrl: 'https://example.edu/original-source', imageAltAr: 'صورة المنحة', status: 'DRAFT',
    })
    expect(draftWithSource.status).toBe(201)
    const draftWithSourceId = (await draftWithSource.json() as { data: { id: string } }).data.id

    const statusOnlyPublication = await adminRequest(`/api/v1/admin/scholarships/${draftWithSourceId}`, 'PATCH', { status: 'PUBLISHED' })
    expect(statusOnlyPublication.status).toBe(200)
    await expect(statusOnlyPublication.json()).resolves.toMatchObject({
      data: { status: 'PUBLISHED', officialSourceUrl: 'https://example.edu/original-source' },
    })

    const reportedPayload = await adminRequest(`/api/v1/admin/scholarships/${draftWithSourceId}`, 'PATCH', {
      summaryAr: 'بيسبيبيسبي',
      status: 'PUBLISHED',
      officialSourceUrl: 'https://www.daad.de/en/studying-in-germany/scholarships/daad-scholarships/',
    })
    expect(reportedPayload.status).toBe(200)
    await expect(reportedPayload.json()).resolves.toMatchObject({
      data: {
        status: 'PUBLISHED',
        summaryAr: 'بيسبيبيسبي',
        officialSourceUrl: 'https://www.daad.de/en/studying-in-germany/scholarships/daad-scholarships/',
      },
    })

    const summaryOnly = await adminRequest(`/api/v1/admin/scholarships/${draftWithSourceId}`, 'PATCH', { summaryAr: 'ملخص محدث' })
    expect(summaryOnly.status).toBe(200)
    await expect(summaryOnly.json()).resolves.toMatchObject({
      data: { status: 'PUBLISHED', officialSourceUrl: 'https://www.daad.de/en/studying-in-germany/scholarships/daad-scholarships/' },
    })

    const clearedSource = await adminRequest(`/api/v1/admin/scholarships/${draftWithSourceId}`, 'PATCH', { officialSourceUrl: null })
    expect(clearedSource.status).toBe(200)
    await expect(clearedSource.json()).resolves.toMatchObject({ data: { officialSourceUrl: null } })
    const publishedWithoutSourceUpdate = await adminRequest(`/api/v1/admin/scholarships/${draftWithSourceId}`, 'PATCH', { summaryAr: 'ملخص محدث بلا مصدر' })
    expect(publishedWithoutSourceUpdate.status).toBe(200)
    await expect(publishedWithoutSourceUpdate.json()).resolves.toMatchObject({ data: { status: 'PUBLISHED', officialSourceUrl: null } })

    const httpSource = await adminRequest(`/api/v1/admin/scholarships/${draftWithSourceId}`, 'PATCH', { officialSourceUrl: 'http://example.edu/source' })
    expect(httpSource.status).toBe(200)
    await expect(httpSource.json()).resolves.toMatchObject({ data: { officialSourceUrl: 'http://example.edu/source' } })
    const emptySource = await adminRequest(`/api/v1/admin/scholarships/${draftWithSourceId}`, 'PATCH', { officialSourceUrl: '' })
    expect(emptySource.status).toBe(400)
    await expect(emptySource.json()).resolves.toMatchObject({ error: { code: 'VALIDATION_ERROR' } })
    const invalidSource = await adminRequest(`/api/v1/admin/scholarships/${draftWithSourceId}`, 'PATCH', { officialSourceUrl: 'ftp://example.edu/source' })
    expect(invalidSource.status).toBe(400)
    await expect(invalidSource.json()).resolves.toMatchObject({ error: { code: 'VALIDATION_ERROR' } })
  })

  it('derives a passed scholarship deadline as CLOSED without hiding or archiving it', async () => {
    const response = await adminRequest('/api/v1/admin/scholarships', 'POST', {
      titleAr: 'منحة مغلقة', slug: 'closed-scholarship', studyLevel: 'BACHELORS', fundingType: 'FULL',
      summaryAr: 'ملخص المنحة', requirementsAr: 'المتطلبات', descriptionAr: 'الوصف', applicationStatus: 'OPEN',
      verifiedDeadline: '2026-10-18T23:59:59.000Z', officialSourceUrl: 'https://example.edu/scholarship', imageAltAr: 'صورة المنحة',
      status: 'PUBLISHED',
    })
    expect(response.status).toBe(201)

    const publicResponse = await app.request('/api/v1/scholarships/closed-scholarship')
    expect(publicResponse.status).toBe(200)
    await expect(publicResponse.json()).resolves.toMatchObject({
      data: { effectiveApplicationStatus: 'CLOSED' },
    })
    const filtered = await app.request('/api/v1/scholarships?applicationStatus=CLOSED')
    await expect(filtered.json()).resolves.toMatchObject({ data: { pagination: { total: 1 } } })
    const adminBody = await response.json() as { data: { status: string } }
    expect(adminBody.data.status).toBe('PUBLISHED')
  })

  it('maps Country study guides and Scholarship legacy detail collections to their public contracts', async () => {
    await contentRepository.create('countries', {
      ...countryInput('country-public-guide'),
      status: 'PUBLISHED',
      studyLanguageAr: null,
      tuitionSummaryAr: 'رسوم تقديرية',
      admissionSummaryAr: null,
      applicationDatesSummaryAr: 'مواعيد التقديم',
      studyGuideSections: [
        { id: '20000000-0000-4000-8000-000000000001', section: 'ACADEMIC_SYSTEM', titleAr: 'النظام الأكاديمي والتخصصات', bodyAr: '<p>نص منسق</p>', displayOrder: 0 },
        { id: '20000000-0000-4000-8000-000000000002', section: 'ADMISSION_DOCUMENTS', titleAr: 'القبول والوثائق المطلوبة', bodyAr: '<p>وثائق</p>', displayOrder: 1 },
        { id: '20000000-0000-4000-8000-000000000003', section: 'COSTS_STUDENT_LIFE', titleAr: 'التكاليف والحياة الطلابية', bodyAr: '<p>تكاليف</p>', displayOrder: 2 },
      ],
    }, { actorAdminId: ADMIN_ID, action: 'test.country.created', resourceType: 'COUNTRY', metadata: {} })

    const country = await app.request('/api/v1/countries/country-public-guide')
    expect(country.status).toBe(200)
    await expect(country.json()).resolves.toMatchObject({
      data: {
        studentFacts: {
          studyLanguageAr: null,
          tuitionSummaryAr: 'رسوم تقديرية',
          admissionSummaryAr: null,
          applicationDatesSummaryAr: 'مواعيد التقديم',
        },
        studyGuide: [
          { section: 'ACADEMIC_SYSTEM', bodyAr: '<p>نص منسق</p>', displayOrder: 0 },
          { section: 'ADMISSION_DOCUMENTS', displayOrder: 1 },
          { section: 'COSTS_STUDENT_LIFE', displayOrder: 2 },
        ],
      },
    })

    await contentRepository.create('scholarships', {
      titleAr: 'منحة تفاصيل عامة', slug: 'public-scholarship-details', studyLevel: 'MASTERS', fundingType: 'FULL',
      summaryAr: 'ملخص', requirementsAr: 'متطلبات', descriptionAr: 'وصف', officialSourceUrl: 'https://example.invalid/source', status: 'PUBLISHED', publishedAt: FIXED_NOW,
      detailItems: [
        { id: '30000000-0000-4000-8000-000000000001', scholarshipId: '30000000-0000-4000-8000-000000000000', kind: 'BENEFIT', titleAr: 'فائدة', descriptionAr: 'تفاصيل الفائدة', displayOrder: 0, category: null, amount: '500', currency: 'USD', coveragePeriod: null, officialSourceUrl: null, verifiedAt: null },
        { id: '30000000-0000-4000-8000-000000000002', scholarshipId: '30000000-0000-4000-8000-000000000000', kind: 'REQUIREMENT', titleAr: 'شرط', descriptionAr: null, displayOrder: 0, category: null, amount: null, currency: null, coveragePeriod: null, officialSourceUrl: null, verifiedAt: null },
        { id: '30000000-0000-4000-8000-000000000003', scholarshipId: '30000000-0000-4000-8000-000000000000', kind: 'APPLICATION_STEP', titleAr: 'خطوة', descriptionAr: null, displayOrder: 0, category: null, amount: null, currency: null, coveragePeriod: null, officialSourceUrl: null, verifiedAt: null },
      ],
    }, { actorAdminId: ADMIN_ID, action: 'test.scholarship.created', resourceType: 'SCHOLARSHIP', metadata: {} })

    const scholarship = await app.request('/api/v1/scholarships/public-scholarship-details')
    expect(scholarship.status).toBe(200)
    const scholarshipBody = await scholarship.json() as { data: Record<string, unknown> }
    expect(scholarshipBody.data).toMatchObject({
      benefitsAr: [{ kind: 'BENEFIT', titleAr: 'فائدة', amount: '500' }],
      requirementItemsAr: [{ kind: 'REQUIREMENT', titleAr: 'شرط' }],
      applicationStepsAr: [{ kind: 'APPLICATION_STEP', titleAr: 'خطوة' }],
    })
    expect(scholarshipBody.data).not.toHaveProperty('stepsAr')

    const openapi = await (await app.request('/openapi.json')).json() as { components: { schemas: Record<string, { properties?: Record<string, unknown> }> } }
    const publicScholarshipSchema = openapi.components.schemas.PublicScholarship
    expect(publicScholarshipSchema).toBeDefined()
    expect(publicScholarshipSchema?.properties).toEqual(expect.objectContaining({
      benefitsAr: expect.anything(),
      requirementItemsAr: expect.anything(),
      applicationStepsAr: expect.anything(),
    }))
  })

  it('paginates related University scholarships and preserves effective CLOSED status', async () => {
    const country = await createCountry({ ...countryInput('romania'), status: 'PUBLISHED' })
    const universityResponse = await adminRequest('/api/v1/admin/universities', 'POST', {
      nameAr: 'جامعة بوخارست', officialName: 'Bucharest University', slug: 'bucharest-university',
      countryId: country.body.data.id, cityAr: 'بوخارست', overviewAr: 'نظرة عامة', summaryAr: 'ملخص الجامعة', imageAltAr: 'صورة الجامعة', status: 'PUBLISHED',
    })
    const universityId = (await universityResponse.json() as { data: { id: string } }).data.id
    for (let index = 1; index <= 4; index += 1) {
      const response = await adminRequest('/api/v1/admin/scholarships', 'POST', {
        titleAr: `منحة ${index}`, slug: `related-scholarship-${index}`, studyLevel: 'BACHELORS', fundingType: 'FULL',
        summaryAr: 'ملخص المنحة', requirementsAr: 'المتطلبات', descriptionAr: 'الوصف', countryId: country.body.data.id, universityId,
        applicationStatus: 'OPEN', ...(index === 1 ? { verifiedDeadline: '2026-10-01T00:00:00.000Z' } : {}),
        officialSourceUrl: `https://example.edu/scholarships/${index}`, imageAltAr: 'صورة المنحة', status: 'PUBLISHED',
      })
      expect(response.status).toBe(201)
    }
    const first = await (await app.request('/api/v1/scholarships?university=bucharest-university&page=1&limit=3')).json() as { data: { items: Array<{ effectiveApplicationStatus: string }>; pagination: { total: number } } }
    const second = await (await app.request('/api/v1/scholarships?university=bucharest-university&page=2&limit=3')).json() as { data: { items: Array<{ effectiveApplicationStatus: string }>; pagination: { total: number } } }
    expect(first.data.pagination.total).toBe(4)
    expect(second.data.items).toHaveLength(1)
    expect([...first.data.items, ...second.data.items].some(({ effectiveApplicationStatus }) => effectiveApplicationStatus === 'CLOSED')).toBe(true)
  })

  it('validates and stores safe structured article blocks with optional relationships', async () => {
    const country = await createCountry({ ...countryInput(), status: 'PUBLISHED' })
    const invalid = await adminRequest('/api/v1/admin/articles', 'POST', {
      titleAr: 'مقال', slug: 'article', summaryAr: 'ملخص', bodyAr: [{ type: 'html', text: '<script>' }],
    })
    expect(invalid.status).toBe(400)

    const valid = await adminRequest('/api/v1/admin/articles', 'POST', {
      titleAr: 'مقال', slug: 'article', summaryAr: 'ملخص',
      bodyAr: [{ type: 'paragraph', text: 'نص آمن يعرض كنص عادي' }],
      countryId: country.body.data.id, coverImageAltAr: 'صورة المقال', status: 'PUBLISHED',
    })
    expect(valid.status).toBe(201)
    expect((await app.request('/api/v1/articles/article')).status).toBe(200)
    const related = await app.request('/api/v1/articles?country=germany')
    await expect(related.json()).resolves.toMatchObject({ data: { pagination: { total: 1 } } })
  })

  it('supports zero, legacy-single, and ordered multiple Article Scholarship associations', async () => {
    const country = await createCountry({ ...countryInput(), status: 'PUBLISHED' })
    const scholarship = async (slug: string, status: 'DRAFT' | 'PUBLISHED' | 'ARCHIVED', deadline?: string) => {
      const response = await adminRequest('/api/v1/admin/scholarships', 'POST', {
        titleAr: `منحة ${slug}`, slug, studyLevel: 'BACHELORS', fundingType: 'FULL', requirementsAr: 'متطلبات', descriptionAr: 'وصف',
        summaryAr: 'ملخص المنحة',
        countryId: country.body.data.id, applicationStatus: 'OPEN', verifiedDeadline: deadline ?? null, imageAltAr: 'صورة المنحة',
        officialSourceUrl: status === 'PUBLISHED' ? `https://example.edu/${slug}` : null, status,
      })
      expect(response.status).toBe(201)
      return (await response.json() as { data: { id: string } }).data.id
    }
    const openId = await scholarship('open-related', 'PUBLISHED', '2027-01-01T00:00:00.000Z')
    const closedId = await scholarship('closed-related', 'PUBLISHED', '2026-10-01T00:00:00.000Z')
    const draftId = await scholarship('draft-related', 'DRAFT')
    const archivedId = await scholarship('archived-related', 'ARCHIVED')
    const base = { titleAr: 'مقال', summaryAr: 'ملخص', bodyAr: [{ type: 'paragraph', text: 'نص' }], coverImageAltAr: 'صورة المقال', status: 'PUBLISHED' }

    const zero = await adminRequest('/api/v1/admin/articles', 'POST', { ...base, slug: 'zero-related' })
    expect(zero.status).toBe(201)
    await expect((await app.request('/api/v1/articles/zero-related')).json()).resolves.toMatchObject({ data: { scholarshipId: null, relatedScholarships: [] } })

    const legacy = await adminRequest('/api/v1/admin/articles', 'POST', { ...base, slug: 'legacy-related', scholarshipId: openId })
    expect(legacy.status).toBe(201)
    await expect(legacy.json()).resolves.toMatchObject({ data: { scholarshipId: openId, scholarshipIds: [openId] } })
    await expect((await app.request('/api/v1/articles/legacy-related')).json()).resolves.toMatchObject({ data: { scholarshipId: openId, relatedScholarships: [{ id: openId }] } })

    const multiple = await adminRequest('/api/v1/admin/articles', 'POST', {
      ...base, slug: 'multiple-related', scholarshipId: closedId,
      scholarshipIds: [closedId, draftId, openId, archivedId],
    })
    expect(multiple.status).toBe(201)
    const multipleBody = await multiple.json() as { data: { id: string; scholarshipIds: string[] } }
    expect(multipleBody.data.scholarshipIds).toEqual([closedId, draftId, openId, archivedId])

    const publicDetail = await (await app.request('/api/v1/articles/multiple-related')).json() as { data: { relatedScholarships: Array<{ id: string; effectiveApplicationStatus: string; country: { id: string } | null }> } }
    expect(publicDetail.data.relatedScholarships.map(({ id }) => id)).toEqual([closedId, openId])
    expect(publicDetail.data.relatedScholarships).toEqual([
      expect.objectContaining({ id: closedId, effectiveApplicationStatus: 'CLOSED', country: { id: country.body.data.id, slug: 'germany', nameAr: 'ألمانيا' } }),
      expect.objectContaining({ id: openId, effectiveApplicationStatus: 'OPEN' }),
    ])

    const listing = await (await app.request('/api/v1/articles')).json() as { data: { items: Array<Record<string, unknown>> } }
    expect(listing.data.items.find(({ slug }) => slug === 'multiple-related')).not.toHaveProperty('relatedScholarships')
    expect(listing.data.items.find(({ slug }) => slug === 'multiple-related')).not.toHaveProperty('scholarshipIds')

    expect((await adminRequest('/api/v1/admin/articles', 'POST', { ...base, slug: 'duplicates', scholarshipIds: [openId, openId] })).status).toBe(400)
    expect((await adminRequest('/api/v1/admin/articles', 'POST', { ...base, slug: 'malformed', scholarshipIds: ['not-a-uuid'] })).status).toBe(400)
    expect((await adminRequest('/api/v1/admin/articles', 'POST', { ...base, slug: 'missing', scholarshipIds: ['22222222-2222-4222-8222-222222222222'] })).status).toBe(400)
    expect((await adminRequest('/api/v1/admin/articles', 'POST', { ...base, slug: 'contradictory', scholarshipId: openId, scholarshipIds: [closedId, openId] })).status).toBe(400)
    expect((await adminRequest('/api/v1/admin/articles', 'POST', { ...base, slug: 'contradictory-null', scholarshipId: null, scholarshipIds: [openId] })).status).toBe(400)

    expect((await adminRequest(`/api/v1/admin/articles/${multipleBody.data.id}`, 'PATCH', { summaryAr: 'ملخص محدث' })).status).toBe(200)
    await expect((await adminRequest(`/api/v1/admin/articles/${multipleBody.data.id}`)).json()).resolves.toMatchObject({ data: { scholarshipIds: [closedId, draftId, openId, archivedId] } })

    const replaced = await adminRequest(`/api/v1/admin/articles/${multipleBody.data.id}`, 'PATCH', { scholarshipIds: [openId, closedId] })
    await expect(replaced.json()).resolves.toMatchObject({ data: { scholarshipId: openId, scholarshipIds: [openId, closedId] } })
    const legacyReplaced = await adminRequest(`/api/v1/admin/articles/${multipleBody.data.id}`, 'PATCH', { scholarshipId: closedId })
    await expect(legacyReplaced.json()).resolves.toMatchObject({ data: { scholarshipId: closedId, scholarshipIds: [closedId] } })
    const cleared = await adminRequest(`/api/v1/admin/articles/${multipleBody.data.id}`, 'PATCH', { scholarshipIds: [] })
    await expect(cleared.json()).resolves.toMatchObject({ data: { scholarshipId: null, scholarshipIds: [], relatedScholarships: [] } })
  })

  it('rolls back Article association replacement when its audit write fails', async () => {
    const createScholarship = async (slug: string) => {
      const response = await adminRequest('/api/v1/admin/scholarships', 'POST', {
        titleAr: slug, slug, studyLevel: 'BACHELORS', fundingType: 'FULL', requirementsAr: 'متطلبات', descriptionAr: 'وصف', status: 'DRAFT',
      })
      return (await response.json() as { data: { id: string } }).data.id
    }
    const firstId = await createScholarship('audit-first')
    const secondId = await createScholarship('audit-second')
    const created = await adminRequest('/api/v1/admin/articles', 'POST', {
      titleAr: 'مقال', slug: 'audit-article', summaryAr: 'ملخص', bodyAr: [{ type: 'paragraph', text: 'نص' }], scholarshipIds: [firstId],
    })
    const articleId = (await created.json() as { data: { id: string } }).data.id
    const successfulAudit = contentRepository.audit.events.at(-1)
    expect(successfulAudit).toMatchObject({ action: 'content.article.created', metadata: { scholarshipAssociationCount: 1 } })
    expect(JSON.stringify(successfulAudit)).not.toContain(firstId)

    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    contentRepository.audit.failNextWrite = true
    const failed = await adminRequest(`/api/v1/admin/articles/${articleId}`, 'PATCH', { scholarshipIds: [secondId] })
    expect(failed.status).toBe(500)
    await expect((await adminRequest(`/api/v1/admin/articles/${articleId}`)).json()).resolves.toMatchObject({ data: { scholarshipId: firstId, scholarshipIds: [firstId] } })
    log.mockRestore()
  })

  it('uses newest-created public defaults while preserving optional Admin manual reorder storage', async () => {
    const first = await contentService.create('services', { titleAr: 'الأولى', slug: 'newest-first', summaryAr: 'ملخص', descriptionAr: 'وصف', imageAltAr: 'صورة الخدمة', status: 'PUBLISHED', createdAt: new Date('2026-01-01T00:00:00.000Z') }, ADMIN_ID)
    const second = await contentService.create('services', { titleAr: 'الثانية', slug: 'newest-second', summaryAr: 'ملخص', descriptionAr: 'وصف', imageAltAr: 'صورة الخدمة', status: 'PUBLISHED', createdAt: new Date('2026-01-02T00:00:00.000Z') }, ADMIN_ID)
    const reordered = await (await adminRequest('/api/v1/admin/services/order', 'PATCH', { orderedIds: [first.id, second.id] })).json() as { data: { items: Array<{ id: string; manualOrder: number }> } }
    expect(reordered.data.items).toEqual([{ id: first.id, manualOrder: 0 }, { id: second.id, manualOrder: 1 }])
    const publicList = await (await app.request('/api/v1/services?limit=50')).json() as { data: { items: Array<{ id: string }> } }
    expect(publicList.data.items.map(({ id }) => id)).toEqual([second.id, first.id])
    expect(publicList.data.items[0]).not.toHaveProperty('manualOrder')
    const manualList = await (await app.request('/api/v1/services?sort=manual&limit=50')).json() as { data: { items: Array<{ id: string }> } }
    expect(manualList.data.items.map(({ id }) => id)).toEqual([first.id, second.id])
  })

  it('tracks feature activation separately from creation and preserves it through ordinary edits', async () => {
    const scholarship = (slug: string, createdAt: Date) => contentService.create('scholarships', {
      titleAr: slug, slug, studyLevel: 'MASTERS', fundingType: 'FULL', summaryAr: 'ملخص المنحة', requirementsAr: 'متطلبات', descriptionAr: 'وصف', officialSourceUrl: `https://example.edu/${slug}`, imageAltAr: 'صورة المنحة', status: 'PUBLISHED', createdAt,
    }, ADMIN_ID)
    const oldRecord = await scholarship('old-featured-today', new Date('2026-01-01T00:00:00.000Z'))
    const newerRecord = await scholarship('newer-featured-yesterday', new Date('2026-02-01T00:00:00.000Z'))
    clock = new Date('2026-11-13T10:00:00.000Z')
    await contentService.update('scholarships', newerRecord.id, { featured: true }, ADMIN_ID)
    const yesterday = (await contentService.getAdmin('scholarships', newerRecord.id)).featuredAt
    clock = new Date('2026-11-14T10:00:00.000Z')
    await contentService.update('scholarships', oldRecord.id, { featured: true }, ADMIN_ID)
    const today = (await contentService.getAdmin('scholarships', oldRecord.id)).featuredAt
    expect(today).toEqual(clock)
    expect(yesterday).toEqual(new Date('2026-11-13T10:00:00.000Z'))
    const featured = await (await app.request('/api/v1/scholarships?featured=true&limit=5')).json() as { data: { items: Array<{ id: string; featuredAt: string }> } }
    expect(featured.data.items.map(({ id }) => id)).toEqual([oldRecord.id, newerRecord.id])
    const adminFeatured = await (await adminRequest('/api/v1/admin/scholarships?featured=true&limit=5')).json() as { data: { items: Array<{ id: string }> } }
    expect(adminFeatured.data.items.map(({ id }) => id)).toEqual([oldRecord.id, newerRecord.id])
    const staleSnapshot = await contentRepository.findById('scholarships', oldRecord.id)
    expect(staleSnapshot).not.toBeNull()
    clock = new Date('2026-11-15T10:00:00.000Z')
    await contentService.update('scholarships', oldRecord.id, { titleAr: 'تحرير لا يغير التمييز' }, ADMIN_ID)
    expect((await contentService.getAdmin('scholarships', oldRecord.id)).featuredAt).toEqual(today)
    await expect(contentRepository.update('scholarships', oldRecord.id, {
      featured: false,
      featuredAt: null,
      __expectedUpdatedAt: staleSnapshot!.updatedAt,
    }, {
      actorAdminId: ADMIN_ID,
      action: 'content.scholarship.updated',
      resourceType: 'SCHOLARSHIP',
      metadata: { changedFields: ['featured'] },
    })).rejects.toMatchObject({ status: 409, code: 'CONTENT_UPDATE_CONFLICT' })
    expect((await contentService.getAdmin('scholarships', oldRecord.id)).featuredAt).toEqual(today)
    await contentService.update('scholarships', oldRecord.id, { featured: false }, ADMIN_ID)
    expect((await contentService.getAdmin('scholarships', oldRecord.id)).featuredAt).toBeNull()
    clock = new Date('2026-11-16T10:00:00.000Z')
    await contentService.update('scholarships', oldRecord.id, { featured: true }, ADMIN_ID)
    expect((await contentService.getAdmin('scholarships', oldRecord.id)).featuredAt).toEqual(clock)
  })

  it('uses featured activation chronology for every public and Admin content collection', async () => {
    for (const resource of ['countries', 'universities', 'scholarships', 'services', 'articles'] as const) {
      const create = (suffix: string, featuredAt: Date, createdAt: Date) => contentRepository.create(resource, {
        ...(resource === 'countries' || resource === 'universities'
          ? { nameAr: `${resource}-${suffix}` }
          : { titleAr: `${resource}-${suffix}` }),
        slug: `${resource}-featured-${suffix}`,
        status: 'PUBLISHED', publishedAt: createdAt, featured: true, featuredAt, createdAt,
      }, { actorAdminId: ADMIN_ID, action: 'test.featured.created', resourceType: 'ARTICLE', metadata: {} })
      const earlier = await create('earlier', new Date('2026-11-01T00:00:00.000Z'), new Date('2026-01-01T00:00:00.000Z'))
      const later = await create('later', new Date('2026-11-02T00:00:00.000Z'), new Date('2026-01-02T00:00:00.000Z'))
      for (const publicOnly of [true, false]) {
        const result = await contentRepository.list(resource, { page: 1, limit: 10, featured: true }, publicOnly, clock)
        expect(result.items.map(({ id }) => id)).toEqual([later.id, earlier.id])
      }
    }
  })

  it('returns five latest featured records and supports pagination-safe exclusion from a newest regular feed', async () => {
    const records = [] as Array<{ id: string }>
    for (let index = 0; index < 7; index += 1) {
      const record = await contentService.create('articles', { titleAr: `مقال ${index}`, slug: `featured-article-${index}`, summaryAr: 'ملخص', bodyAr: [{ type: 'paragraph', text: 'نص' }], coverImageAltAr: 'صورة المقال', status: 'PUBLISHED', createdAt: new Date(`2026-01-${String(index + 1).padStart(2, '0')}T00:00:00.000Z`) }, ADMIN_ID)
      clock = new Date(`2026-11-${String(index + 1).padStart(2, '0')}T00:00:00.000Z`)
      await contentService.update('articles', record.id, { featured: true }, ADMIN_ID)
      records.push(record)
    }
    const featured = await (await app.request('/api/v1/articles?featured=true&limit=5')).json() as { data: { items: Array<{ id: string }>; pagination: { total: number } } }
    const displayed = featured.data.items.map(({ id }) => id)
    expect(displayed).toEqual(records.slice().reverse().slice(0, 5).map(({ id }) => id))
    expect(featured.data.pagination.total).toBe(7)
    const regular = await (await app.request(`/api/v1/articles?limit=50&excludeIds=${displayed.join(',')}`)).json() as { data: { items: Array<{ id: string }>; pagination: { total: number } } }
    expect(regular.data.pagination.total).toBe(2)
    expect(regular.data.items.map(({ id }) => id)).toEqual(records.slice(0, 2).reverse().map(({ id }) => id))
    expect((await app.request(`/api/v1/articles?excludeIds=${displayed[0]},${displayed[0]}`)).status).toBe(400)
  })

  it('keeps featured=false separate and preserves explicit Scholarship deadline sorting', async () => {
    const featured = await contentService.create('scholarships', { titleAr: 'مميزة', slug: 'featured-filter', studyLevel: 'MASTERS', fundingType: 'FULL', summaryAr: 'ملخص', requirementsAr: 'متطلبات', descriptionAr: 'وصف', officialSourceUrl: 'https://example.edu/featured-filter', imageAltAr: 'صورة المنحة', featured: true, verifiedDeadline: '2030-01-01T00:00:00.000Z', status: 'PUBLISHED', createdAt: new Date('2026-01-01T00:00:00.000Z') }, ADMIN_ID)
    const regular = await contentService.create('scholarships', { titleAr: 'عادية', slug: 'regular-filter', studyLevel: 'MASTERS', fundingType: 'FULL', summaryAr: 'ملخص', requirementsAr: 'متطلبات', descriptionAr: 'وصف', officialSourceUrl: 'https://example.edu/regular-filter', imageAltAr: 'صورة المنحة', verifiedDeadline: '2027-01-01T00:00:00.000Z', status: 'PUBLISHED', createdAt: new Date('2026-02-01T00:00:00.000Z') }, ADMIN_ID)
    const all = await (await app.request('/api/v1/scholarships?limit=50')).json() as { data: { items: Array<{ id: string }> } }
    expect(all.data.items.map(({ id }) => id)).toEqual([regular.id, featured.id])
    const nonFeatured = await (await app.request('/api/v1/scholarships?featured=false&limit=50')).json() as { data: { items: Array<{ id: string }> } }
    expect(nonFeatured.data.items.map(({ id }) => id)).toEqual([regular.id])
    const byDeadline = await (await app.request('/api/v1/scholarships?sort=deadline&limit=50')).json() as { data: { items: Array<{ id: string }> } }
    expect(byDeadline.data.items.map(({ id }) => id)).toEqual([regular.id, featured.id])
  })

  it('lets an ADMIN delete safe content regardless of publication status and reports protected impacts', async () => {
    const safe = await contentService.create('services', {
      titleAr: 'خدمة مستقلة', slug: 'independent-service', summaryAr: 'ملخص', descriptionAr: 'وصف', status: 'DRAFT',
    }, ADMIN_ID)
    expect((await app.request(`/api/v1/admin/services/${safe.id}`, { method: 'DELETE', headers: { Origin: ORIGIN } })).status).toBe(401)
    const deleted = await adminRequest(`/api/v1/admin/services/${safe.id}`, 'DELETE')
    expect(deleted.status).toBe(200)
    await expect(deleted.json()).resolves.toMatchObject({ success: true, data: { id: safe.id, impact: { outcome: 'SAFE', target: { id: safe.id, status: 'DRAFT' } } } })
    expect((await adminRequest(`/api/v1/admin/services/${safe.id}`)).status).toBe(404)
    expect(contentRepository.audit.events).toEqual(expect.arrayContaining([
      expect.objectContaining({ action: 'content.services.hard_deleted', resourceId: safe.id }),
    ]))
    const safeArticle = await contentService.create('articles', {
      titleAr: 'مقال مستقل', slug: 'independent-article', summaryAr: 'ملخص', bodyAr: [{ type: 'paragraph', text: 'نص' }], status: 'DRAFT',
    }, ADMIN_ID)
    expect((await adminRequest(`/api/v1/admin/articles/${safeArticle.id}`, 'DELETE')).status).toBe(200)
    expect((await adminRequest(`/api/v1/admin/articles/${safeArticle.id}`)).status).toBe(404)
    const superAdminSafe = await contentService.create('services', {
      titleAr: 'خدمة مؤرشفة مستقلة', slug: 'independent-archived-service', summaryAr: 'ملخص', descriptionAr: 'وصف', status: 'ARCHIVED',
    }, ADMIN_ID)
    expect((await adminRequest(`/api/v1/admin/services/${superAdminSafe.id}`, 'DELETE', undefined, 'SUPER_ADMIN')).status).toBe(200)
    expect((await adminRequest('/api/v1/admin/services/not-a-uuid', 'DELETE')).status).toBe(400)
    expect((await adminRequest('/api/v1/admin/services/22222222-2222-4222-8222-222222222222', 'DELETE')).status).toBe(404)

    const published = await contentService.create('services', {
      titleAr: 'خدمة منشورة', slug: 'published-service', summaryAr: 'ملخص', descriptionAr: 'وصف', imageAltAr: 'صورة الخدمة', status: 'PUBLISHED',
    }, ADMIN_ID)
    const publishedDelete = await adminRequest(`/api/v1/admin/services/${published.id}`, 'DELETE')
    expect(publishedDelete.status).toBe(200)
    await expect(publishedDelete.json()).resolves.toMatchObject({ success: true, data: { id: published.id, impact: { outcome: 'SAFE', target: { id: published.id, status: 'PUBLISHED' } } } })
    expect((await adminRequest(`/api/v1/admin/services/${published.id}`)).status).toBe(404)

    const archivedArticle = await contentService.create('articles', {
      titleAr: 'مقال مؤرشف', slug: 'archived-article', summaryAr: 'ملخص', bodyAr: [{ type: 'paragraph', text: 'نص' }], status: 'ARCHIVED',
    }, ADMIN_ID)
    expect((await adminRequest(`/api/v1/admin/articles/${archivedArticle.id}`, 'DELETE')).status).toBe(200)

    const linkedCountry = await contentService.create('countries', {
      nameAr: 'بلد المقال', slug: 'article-link-country', introductionAr: 'مقدمة', detailsAr: 'تفاصيل', status: 'DRAFT',
    }, ADMIN_ID)
    const linkedUniversity = await contentService.create('universities', {
      nameAr: 'جامعة المقال', officialName: 'Article Link University', slug: 'article-link-university', countryId: linkedCountry.id, cityAr: 'مدينة', overviewAr: 'نظرة عامة', status: 'DRAFT',
    }, ADMIN_ID)
    const linkedScholarship = await contentService.create('scholarships', {
      titleAr: 'منحة المقال', slug: 'article-link-scholarship', studyLevel: 'MASTERS', fundingType: 'FULL', requirementsAr: 'متطلبات', descriptionAr: 'وصف', status: 'DRAFT',
    }, ADMIN_ID)
    const linkedArticle = await contentService.create('articles', {
      titleAr: 'مقال مرتبط', slug: 'published-linked-article', summaryAr: 'ملخص', bodyAr: [{ type: 'paragraph', text: 'نص' }],
      countryId: linkedCountry.id, universityId: linkedUniversity.id, scholarshipIds: [linkedScholarship.id], coverImageAltAr: 'صورة المقال', status: 'PUBLISHED',
    }, ADMIN_ID)
    contentRepository.setDeletionImpact('articles', linkedArticle.id, [
      impactItem('ARTICLE_SCHOLARSHIP', 'UNLINK', 1, 'article.relatedScholarships', 'ARTICLE_SCHOLARSHIP_LINKS_UNLINK', { sampleIds: [linkedScholarship.id] }),
    ])
    const linkedArticleDelete = await adminRequest(`/api/v1/admin/articles/${linkedArticle.id}`, 'DELETE')
    expect(linkedArticleDelete.status).toBe(200)
    await expect(linkedArticleDelete.json()).resolves.toMatchObject({ success: true, data: { id: linkedArticle.id, impact: { outcome: 'SAFE', items: expect.arrayContaining([expect.objectContaining({ effect: 'UNLINK', resourceType: 'ARTICLE_SCHOLARSHIP' })]) } } })
    expect((await adminRequest(`/api/v1/admin/articles/${linkedArticle.id}`)).status).toBe(404)
    expect((await adminRequest(`/api/v1/admin/countries/${linkedCountry.id}`)).status).toBe(200)
    expect((await adminRequest(`/api/v1/admin/universities/${linkedUniversity.id}`)).status).toBe(200)
    expect((await adminRequest(`/api/v1/admin/scholarships/${linkedScholarship.id}`)).status).toBe(200)

    const nestedService = await contentService.create('services', {
      titleAr: 'خدمة تفاصيل', slug: 'service-with-details', summaryAr: 'ملخص', descriptionAr: 'وصف', status: 'DRAFT',
    }, ADMIN_ID)
    contentRepository.setDeletionImpact('services', nestedService.id, [
      impactItem('SERVICE_DETAIL_ITEM', 'DELETE', 2, 'service.detailItems', 'SERVICE_DETAILS_CASCADE', { sampleIds: ['20000000-0000-4000-8000-000000000001'] }),
    ])
    const nestedDelete = await adminRequest(`/api/v1/admin/services/${nestedService.id}`, 'DELETE')
    expect(nestedDelete.status).toBe(409)
    await expect(nestedDelete.json()).resolves.toMatchObject({ error: { code: 'DELETE_REQUIRES_CONFIRMATION', details: { impact: { items: expect.arrayContaining([expect.objectContaining({ effect: 'DELETE', relationshipPath: 'service.detailItems' })]) } } } })

    const country = await contentService.create('countries', {
      nameAr: 'بلد مرتبط', slug: 'country-with-university', introductionAr: 'مقدمة', detailsAr: 'تفاصيل', status: 'DRAFT',
    }, ADMIN_ID)
    contentRepository.setDeletionImpact('countries', country.id, [
      impactItem('UNIVERSITY', 'BLOCK', 1, 'country.universities', 'COUNTRY_UNIVERSITIES_RESTRICT', { sampleIds: ['20000000-0000-4000-8000-000000000002'] }),
      impactItem('UNIVERSITY_PROGRAM', 'BLOCK', 1, 'country.universities.programs', 'TRANSITIVE_UNIVERSITY_PROGRAM_RESTRICT'),
    ])
    const countryDelete = await adminRequest(`/api/v1/admin/countries/${country.id}`, 'DELETE')
    expect(countryDelete.status).toBe(409)
    await expect(countryDelete.json()).resolves.toMatchObject({ error: { code: 'DELETE_BLOCKED', details: { impact: { outcome: 'BLOCKED', items: expect.arrayContaining([expect.objectContaining({ relationshipPath: 'country.universities' }), expect.objectContaining({ relationshipPath: 'country.universities.programs' })]) } } } })

    const university = await contentService.create('universities', {
      nameAr: 'جامعة مرتبطة', officialName: 'Related University', slug: 'university-with-program', countryId: country.id, cityAr: 'مدينة', overviewAr: 'نظرة عامة', status: 'DRAFT',
    }, ADMIN_ID)
    contentRepository.setDeletionImpact('universities', university.id, [
      impactItem('UNIVERSITY_PROGRAM', 'BLOCK', 1, 'university.programs', 'UNIVERSITY_PROGRAMS_RESTRICT'),
      impactItem('UNIVERSITY_GALLERY_IMAGE', 'BLOCK', 1, 'university.galleryImages', 'UNIVERSITY_GALLERY_RESTRICT'),
    ])
    await expect((await adminRequest(`/api/v1/admin/universities/${university.id}`, 'DELETE')).json()).resolves.toMatchObject({ error: { code: 'DELETE_BLOCKED', details: { impact: { items: expect.arrayContaining([expect.objectContaining({ resourceType: 'UNIVERSITY_PROGRAM' }), expect.objectContaining({ resourceType: 'UNIVERSITY_GALLERY_IMAGE' })]) } } } })

    const scholarship = await contentService.create('scholarships', {
      titleAr: 'منحة تفاصيل', slug: 'scholarship-with-details', studyLevel: 'MASTERS', fundingType: 'FULL', requirementsAr: 'متطلبات', descriptionAr: 'وصف', status: 'DRAFT',
    }, ADMIN_ID)
    contentRepository.setDeletionImpact('scholarships', scholarship.id, [
      impactItem('SCHOLARSHIP_DETAIL_ITEM', 'DELETE', 1, 'scholarship.detailItems', 'SCHOLARSHIP_DETAILS_CASCADE'),
      impactItem('STUDENT_APPLICATION', 'BLOCK', 1, 'scholarship.studentApplications', 'STUDENT_APPLICATION_HISTORY_PROTECTED'),
    ])
    await expect((await adminRequest(`/api/v1/admin/scholarships/${scholarship.id}`, 'DELETE')).json()).resolves.toMatchObject({ error: { code: 'DELETE_BLOCKED', details: { impact: { items: expect.arrayContaining([expect.objectContaining({ resourceType: 'SCHOLARSHIP_DETAIL_ITEM' }), expect.objectContaining({ code: 'STUDENT_APPLICATION_HISTORY_PROTECTED' })]) } } } })

    const uncertain = await contentService.create('services', {
      titleAr: 'خدمة غير مؤكدة', slug: 'unknown-service', summaryAr: 'ملخص', descriptionAr: 'وصف', status: 'ARCHIVED',
    }, ADMIN_ID)
    contentRepository.setDeletionImpact('services', uncertain.id, [], false)
    await expect((await adminRequest(`/api/v1/admin/services/${uncertain.id}`, 'DELETE')).json()).resolves.toMatchObject({ error: { code: 'DELETE_BLOCKED', details: { impact: { items: expect.arrayContaining([expect.objectContaining({ effect: 'UNKNOWN', code: 'RELATIONSHIP_ANALYSIS_INCOMPLETE' })]) } } } })

    const demo = await contentService.create('services', {
      titleAr: 'خدمة تجريبية', slug: 'demo-e2e-protected-service', summaryAr: 'ملخص', descriptionAr: 'وصف', status: 'ARCHIVED',
    }, ADMIN_ID)
    await expect((await adminRequest(`/api/v1/admin/services/${demo.id}`, 'DELETE')).json()).resolves.toMatchObject({ error: { code: 'DELETE_BLOCKED', details: { impact: { items: expect.arrayContaining([expect.objectContaining({ code: 'DEMO_FIXTURE_PROTECTED' })]) } } } })
    const demoArticle = await contentService.create('articles', {
      titleAr: 'مقال تجريبي', slug: 'demo-e2e-protected-article', summaryAr: 'ملخص', bodyAr: [{ type: 'paragraph', text: 'نص' }], status: 'ARCHIVED',
    }, ADMIN_ID)
    await expect((await adminRequest(`/api/v1/admin/articles/${demoArticle.id}`, 'DELETE')).json()).resolves.toMatchObject({ error: { code: 'DELETE_BLOCKED', details: { impact: { items: expect.arrayContaining([expect.objectContaining({ code: 'DEMO_FIXTURE_PROTECTED' })]) } } } })

    const rollback = await contentService.create('services', {
      titleAr: 'خدمة تدقيق', slug: 'audit-rollback-service', summaryAr: 'ملخص', descriptionAr: 'وصف', status: 'DRAFT',
    }, ADMIN_ID)
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    contentRepository.audit.failNextWrite = true
    expect((await adminRequest(`/api/v1/admin/services/${rollback.id}`, 'DELETE')).status).toBe(500)
    expect((await adminRequest(`/api/v1/admin/services/${rollback.id}`)).status).toBe(200)
    log.mockRestore()
  })

  it('requires a fresh SUPER_ADMIN challenge before explicitly confirmed hard deletion', async () => {
    const confirmable = await contentService.create('services', {
      titleAr: 'خدمة مؤكدة', slug: 'confirmed-service-delete', summaryAr: 'ملخص', descriptionAr: 'وصف', imageAltAr: 'صورة الخدمة', status: 'PUBLISHED',
    }, ADMIN_ID)
    contentRepository.setDeletionImpact('services', confirmable.id, [
      impactItem('SERVICE_DETAIL_ITEM', 'DELETE', 2, 'service.detailItems', 'SERVICE_DETAILS_EXPLICIT_DELETE'),
    ])

    const adminPreflight = await adminRequest(`/api/v1/admin/services/${confirmable.id}`, 'DELETE')
    expect(adminPreflight.status).toBe(409)
    await expect(adminPreflight.json()).resolves.toMatchObject({ error: { code: 'DELETE_REQUIRES_CONFIRMATION', details: { impact: { outcome: 'REQUIRES_CONFIRMATION' } } } })

    const superPreflight = await adminRequest(`/api/v1/admin/services/${confirmable.id}`, 'DELETE', undefined, 'SUPER_ADMIN')
    expect(superPreflight.status).toBe(409)
    const superPreflightBody = await superPreflight.json() as { error: { details: { confirmation: { challengeId: string; expiresAt: string } } } }
    expect(superPreflightBody.error.details.confirmation.challengeId).toMatch(/^[0-9a-f-]{36}$/)
    expect(superPreflightBody.error.details.confirmation.expiresAt).toBe('2026-10-19T12:05:00.000Z')

    const forbidden = await adminRequest(
      `/api/v1/admin/services/${confirmable.id}/hard-delete/confirm`,
      'POST',
      { challengeId: superPreflightBody.error.details.confirmation.challengeId },
    )
    expect(forbidden.status).toBe(403)
    expect((await adminRequest(
      `/api/v1/admin/services/${confirmable.id}/hard-delete/confirm`,
      'POST',
      { challengeId: 'not-a-uuid' },
      'SUPER_ADMIN',
    )).status).toBe(400)

    const confirmed = await adminRequest(
      `/api/v1/admin/services/${confirmable.id}/hard-delete/confirm`,
      'POST',
      { challengeId: superPreflightBody.error.details.confirmation.challengeId },
      'SUPER_ADMIN',
    )
    expect(confirmed.status).toBe(200)
    await expect(confirmed.json()).resolves.toMatchObject({ success: true, data: { id: confirmable.id, impact: { outcome: 'REQUIRES_CONFIRMATION' } } })
    expect((await adminRequest(`/api/v1/admin/services/${confirmable.id}`)).status).toBe(404)
    expect(contentRepository.audit.events).toEqual(expect.arrayContaining([
      expect.objectContaining({ actorAdminId: SUPER_ADMIN_ID, action: 'content.services.hard_deleted', resourceId: confirmable.id, metadata: expect.objectContaining({ deletionMode: 'CONFIRMED' }) }),
    ]))

    const country = await contentService.create('countries', {
      nameAr: 'بلد للحذف', slug: 'confirmed-country-delete', introductionAr: 'مقدمة', detailsAr: 'تفاصيل', imageUrl: 'https://example.invalid/confirmed-country.webp', imageAltAr: 'صورة بلد للحذف', status: 'PUBLISHED',
    }, ADMIN_ID)
    contentRepository.setDeletionImpact('countries', country.id, [
      impactItem('COUNTRY_STUDY_GUIDE_SECTION', 'DELETE', 1, 'country.studyGuideSections', 'COUNTRY_GUIDES_EXPLICIT_DELETE'),
      impactItem('ARTICLE', 'UNLINK', 1, 'country.articles', 'COUNTRY_ARTICLES_UNLINK'),
    ])
    const countryPreflight = await adminRequest(`/api/v1/admin/countries/${country.id}`, 'DELETE', undefined, 'SUPER_ADMIN')
    const countryChallenge = (await countryPreflight.json() as { error: { details: { confirmation: { challengeId: string } } } }).error.details.confirmation.challengeId
    expect((await adminRequest(`/api/v1/admin/countries/${country.id}/hard-delete/confirm`, 'POST', { challengeId: countryChallenge }, 'SUPER_ADMIN')).status).toBe(200)

    const universityParent = await contentService.create('countries', {
      nameAr: 'بلد الجامعة', slug: 'university-delete-country', introductionAr: 'مقدمة', detailsAr: 'تفاصيل', imageUrl: 'https://example.invalid/university-country.webp', imageAltAr: 'صورة بلد الجامعة', status: 'PUBLISHED',
    }, ADMIN_ID)
    const university = await contentService.create('universities', {
      nameAr: 'جامعة للحذف', officialName: 'Delete University', slug: 'confirmed-university-delete', countryId: universityParent.id, cityAr: 'مدينة', overviewAr: 'نظرة عامة', summaryAr: 'ملخص الجامعة', imageAltAr: 'صورة الجامعة', status: 'PUBLISHED',
    }, ADMIN_ID)
    contentRepository.setDeletionImpact('universities', university.id, [
      impactItem('UNIVERSITY_PROGRAM', 'DELETE', 1, 'university.programs', 'UNIVERSITY_PROGRAMS_EXPLICIT_DELETE'),
      impactItem('SCHOLARSHIP', 'UNLINK', 1, 'university.scholarships', 'UNIVERSITY_SCHOLARSHIPS_UNLINK'),
    ])
    const universityPreflight = await adminRequest(`/api/v1/admin/universities/${university.id}`, 'DELETE', undefined, 'SUPER_ADMIN')
    const universityChallenge = (await universityPreflight.json() as { error: { details: { confirmation: { challengeId: string } } } }).error.details.confirmation.challengeId
    expect((await adminRequest(`/api/v1/admin/universities/${university.id}/hard-delete/confirm`, 'POST', { challengeId: universityChallenge }, 'SUPER_ADMIN')).status).toBe(200)

    const scholarship = await contentService.create('scholarships', {
      titleAr: 'منحة للحذف', slug: 'confirmed-scholarship-delete', studyLevel: 'MASTERS', fundingType: 'FULL', summaryAr: 'ملخص المنحة', requirementsAr: 'متطلبات', descriptionAr: 'وصف', officialSourceUrl: 'https://example.invalid/confirmed-delete', imageAltAr: 'صورة المنحة', status: 'PUBLISHED',
    }, ADMIN_ID)
    contentRepository.setDeletionImpact('scholarships', scholarship.id, [
      impactItem('SCHOLARSHIP_DETAIL_ITEM', 'DELETE', 1, 'scholarship.detailItems', 'SCHOLARSHIP_DETAILS_EXPLICIT_DELETE'),
      impactItem('ARTICLE_SCHOLARSHIP', 'UNLINK', 1, 'scholarship.relatedArticles', 'SCHOLARSHIP_ARTICLE_LINKS_UNLINK'),
    ])
    const scholarshipPreflight = await adminRequest(`/api/v1/admin/scholarships/${scholarship.id}`, 'DELETE', undefined, 'SUPER_ADMIN')
    const scholarshipChallenge = (await scholarshipPreflight.json() as { error: { details: { confirmation: { challengeId: string } } } }).error.details.confirmation.challengeId
    expect((await adminRequest(`/api/v1/admin/scholarships/${scholarship.id}/hard-delete/confirm`, 'POST', { challengeId: scholarshipChallenge }, 'SUPER_ADMIN')).status).toBe(200)

    const article = await contentService.create('articles', {
      titleAr: 'مقال للحذف', slug: 'confirmed-article-delete', summaryAr: 'ملخص', bodyAr: [{ type: 'paragraph', text: 'نص' }], coverImageAltAr: 'صورة المقال', status: 'PUBLISHED',
    }, ADMIN_ID)
    contentRepository.setDeletionImpact('articles', article.id, [
      impactItem('ARTICLE_SCHOLARSHIP', 'UNLINK', 1, 'article.relatedScholarships', 'ARTICLE_SCHOLARSHIP_LINKS_UNLINK'),
    ])
    expect((await adminRequest(`/api/v1/admin/articles/${article.id}`, 'DELETE')).status).toBe(200)
    expect((await adminRequest(`/api/v1/admin/articles/${article.id}`)).status).toBe(404)
    expect(contentRepository.audit.events).toEqual(expect.arrayContaining([
      expect.objectContaining({ actorAdminId: ADMIN_ID, action: 'content.articles.hard_deleted', resourceId: article.id }),
    ]))

    const stale = await contentService.create('services', {
      titleAr: 'خدمة متغيرة', slug: 'stale-confirmed-service', summaryAr: 'ملخص', descriptionAr: 'وصف', imageAltAr: 'صورة الخدمة', status: 'PUBLISHED',
    }, ADMIN_ID)
    contentRepository.setDeletionImpact('services', stale.id, [
      impactItem('SERVICE_DETAIL_ITEM', 'DELETE', 1, 'service.detailItems', 'SERVICE_DETAILS_EXPLICIT_DELETE'),
    ])
    const stalePreflight = await adminRequest(`/api/v1/admin/services/${stale.id}`, 'DELETE', undefined, 'SUPER_ADMIN')
    const staleChallenge = (await stalePreflight.json() as { error: { details: { confirmation: { challengeId: string } } } }).error.details.confirmation.challengeId
    contentRepository.setDeletionImpact('services', stale.id, [
      impactItem('SERVICE_DETAIL_ITEM', 'DELETE', 2, 'service.detailItems', 'SERVICE_DETAILS_EXPLICIT_DELETE'),
    ])
    const staleConfirm = await adminRequest(`/api/v1/admin/services/${stale.id}/hard-delete/confirm`, 'POST', { challengeId: staleChallenge }, 'SUPER_ADMIN')
    expect(staleConfirm.status).toBe(409)
    await expect(staleConfirm.json()).resolves.toMatchObject({ error: { code: 'DELETE_REQUIRES_CONFIRMATION', details: { impact: { items: expect.arrayContaining([expect.objectContaining({ count: 2 })]) }, confirmation: { challengeId: expect.any(String) } } } })
    expect((await adminRequest(`/api/v1/admin/services/${stale.id}`)).status).toBe(200)

    const expired = await contentService.create('services', {
      titleAr: 'خدمة منتهية', slug: 'expired-confirmed-service', summaryAr: 'ملخص', descriptionAr: 'وصف', status: 'ARCHIVED',
    }, ADMIN_ID)
    contentRepository.setDeletionImpact('services', expired.id, [
      impactItem('SERVICE_DETAIL_ITEM', 'DELETE', 1, 'service.detailItems', 'SERVICE_DETAILS_EXPLICIT_DELETE'),
    ])
    const expiredPreflight = await adminRequest(`/api/v1/admin/services/${expired.id}`, 'DELETE', undefined, 'SUPER_ADMIN')
    const expiredChallenge = (await expiredPreflight.json() as { error: { details: { confirmation: { challengeId: string } } } }).error.details.confirmation.challengeId
    contentRepository.expireDeletionChallenge(expiredChallenge)
    expect((await adminRequest(`/api/v1/admin/services/${expired.id}/hard-delete/confirm`, 'POST', { challengeId: expiredChallenge }, 'SUPER_ADMIN')).status).toBe(409)
    expect((await adminRequest(`/api/v1/admin/services/${expired.id}`)).status).toBe(200)

    const concurrent = await contentService.create('services', {
      titleAr: 'خدمة متزامنة', slug: 'concurrent-confirmed-service', summaryAr: 'ملخص', descriptionAr: 'وصف', imageAltAr: 'صورة الخدمة', status: 'PUBLISHED',
    }, ADMIN_ID)
    contentRepository.setDeletionImpact('services', concurrent.id, [
      impactItem('SERVICE_DETAIL_ITEM', 'DELETE', 1, 'service.detailItems', 'SERVICE_DETAILS_EXPLICIT_DELETE'),
    ])
    const concurrentPreflight = await adminRequest(`/api/v1/admin/services/${concurrent.id}`, 'DELETE', undefined, 'SUPER_ADMIN')
    const concurrentChallenge = (await concurrentPreflight.json() as { error: { details: { confirmation: { challengeId: string } } } }).error.details.confirmation.challengeId
    const concurrentResults = await Promise.all([
      adminRequest(`/api/v1/admin/services/${concurrent.id}/hard-delete/confirm`, 'POST', { challengeId: concurrentChallenge }, 'SUPER_ADMIN'),
      adminRequest(`/api/v1/admin/services/${concurrent.id}/hard-delete/confirm`, 'POST', { challengeId: concurrentChallenge }, 'SUPER_ADMIN'),
    ])
    expect(concurrentResults.map(({ status }) => status).sort()).toEqual([200, 404])
    expect((await adminRequest(`/api/v1/admin/services/${concurrent.id}`)).status).toBe(404)

    const rollback = await contentService.create('services', {
      titleAr: 'خدمة تراجع', slug: 'confirmed-rollback-service', summaryAr: 'ملخص', descriptionAr: 'وصف', imageAltAr: 'صورة الخدمة', status: 'PUBLISHED',
    }, ADMIN_ID)
    contentRepository.setDeletionImpact('services', rollback.id, [
      impactItem('SERVICE_DETAIL_ITEM', 'DELETE', 1, 'service.detailItems', 'SERVICE_DETAILS_EXPLICIT_DELETE'),
    ])
    const rollbackPreflight = await adminRequest(`/api/v1/admin/services/${rollback.id}`, 'DELETE', undefined, 'SUPER_ADMIN')
    const rollbackChallenge = (await rollbackPreflight.json() as { error: { details: { confirmation: { challengeId: string } } } }).error.details.confirmation.challengeId
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    contentRepository.audit.failNextWrite = true
    expect((await adminRequest(`/api/v1/admin/services/${rollback.id}/hard-delete/confirm`, 'POST', { challengeId: rollbackChallenge }, 'SUPER_ADMIN')).status).toBe(500)
    expect((await adminRequest(`/api/v1/admin/services/${rollback.id}`)).status).toBe(200)
    log.mockRestore()
  })

  it('documents all 45 content operations and exposes five hard-delete confirmation routes', async () => {
    const response = await app.request('/openapi.json')
    const document = await response.json() as {
      paths: Record<string, Record<string, { tags?: string[] }>>
    }
    for (const resource of ['countries', 'universities', 'scholarships', 'services', 'articles']) {
      expect(document.paths[`/api/v1/${resource}`]?.get).toBeDefined()
      expect(document.paths[`/api/v1/${resource}/{slug}`]?.get).toBeDefined()
      expect(document.paths[`/api/v1/admin/${resource}`]?.get).toBeDefined()
      expect(document.paths[`/api/v1/admin/${resource}`]?.post).toBeDefined()
      expect(document.paths[`/api/v1/admin/${resource}/{id}`]?.get).toBeDefined()
      expect(document.paths[`/api/v1/admin/${resource}/{id}`]?.patch).toBeDefined()
      expect(document.paths[`/api/v1/admin/${resource}/{id}`]?.delete).toBeDefined()
      expect(document.paths[`/api/v1/admin/${resource}/{id}/hard-delete/confirm`]?.post).toBeDefined()
      const label = resource[0]?.toUpperCase() + resource.slice(1)
      expect(document.paths[`/api/v1/${resource}`]?.get?.tags).toEqual([`Public — ${label}`])
      expect(document.paths[`/api/v1/admin/${resource}`]?.post?.tags).toEqual([`Admin — ${label}`])
    }
  })
})
