import { beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { createApp } from '../src/app.js'
import { ACCESS_COOKIE_NAME } from '../src/auth/constants.js'
import { signAccessToken } from '../src/auth/crypto.js'
import type { AuthRuntime } from '../src/auth/runtime.js'
import { AuthService } from '../src/auth/service.js'
import type { AuthConfig } from '../src/config/env.js'
import type { ContentRuntime } from '../src/content/runtime.js'
import { ArticleSeoSuggestionService, type ArticleSeoSuggestionRepository, type GeminiSeoClient } from '../src/content/seo-suggestions.js'
import { ContentService } from '../src/content/service.js'
import { InMemoryAuthRepository } from './helpers/in-memory-auth-repository.js'
import { InMemoryContentRepository } from './helpers/in-memory-content-repository.js'

const ORIGIN = 'https://admin.tareeq-academy.com'
const JWT_SECRET = 'seo-suggestions-api-test-secret-that-is-longer-than-thirty-two-characters'
const ADMIN_ID = 'a4a2ec6a-c2e0-48ca-99e4-d11353120b20'
const SUPER_ADMIN_ID = '11111111-1111-4111-8111-111111111111'
const input = { titleAr: 'دليل الدراسة', summaryAr: 'ملخص عربي صالح', bodyAr: [{ type: 'paragraph', text: 'راجع https://example.edu/admissions.' }] }

const config: AuthConfig = {
  databaseUrl: 'postgresql://unused:unused@localhost:5432/unused', jwtSecret: JWT_SECRET,
  allowedOrigins: [ORIGIN], publicAllowedOrigins: ['https://tareeq-academy.com'], isProduction: false,
}

describe('unsaved Article suggestion APIs', () => {
  let app: ReturnType<typeof createApp>
  let adminToken: string
  let superAdminToken: string
  let reads: number
  let quotaCalls: number
  let contentCalls: number
  let seoCalls: number
  let seoSlugRequests: boolean[]
  let contentRepository: InMemoryContentRepository

  beforeAll(async () => {
    adminToken = await signAccessToken({ id: ADMIN_ID, role: 'ADMIN' }, JWT_SECRET)
    superAdminToken = await signAccessToken({ id: SUPER_ADMIN_ID, role: 'SUPER_ADMIN' }, JWT_SECRET)
  })

  beforeEach(() => {
    reads = 0
    quotaCalls = 0
    contentCalls = 0
    seoCalls = 0
    seoSlugRequests = []
    const authRepository = new InMemoryAuthRepository()
    authRepository.addUser({ id: ADMIN_ID, name: 'Admin', email: 'admin@example.invalid', passwordHash: '$argon2id$test', role: 'ADMIN', isActive: true })
    authRepository.addUser({ id: SUPER_ADMIN_ID, name: 'Super', email: 'super@example.invalid', passwordHash: '$argon2id$test', role: 'SUPER_ADMIN', isActive: true })
    const repository: ArticleSeoSuggestionRepository = {
      findArticleSeoSource: async () => { reads += 1; return null },
      consumeGeminiDailyQuota: async () => { quotaCalls += 1; return true },
    }
    const client: GeminiSeoClient = {
      suggest: async (_source, options) => {
        seoCalls += 1
        seoSlugRequests.push(options?.includeSlug === true)
        return {
          seoTitleAr: 'دليل الدراسة الجامعية', seoDescriptionAr: 'وصف عربي صالح لمحركات البحث.',
          ...(options?.includeSlug ? { slug: 'university-study-guide' } : {}),
        }
      },
      suggestBody: async () => ({ bodyAr: input.bodyAr }),
      suggestContent: async () => { contentCalls += 1; return { titleAr: 'دليل الدراسة الجامعية', summaryAr: 'ملخص عربي واضح', bodyAr: input.bodyAr } },
    }
    contentRepository = new InMemoryContentRepository()
    const contentService = new ContentService(contentRepository)
    const contentRuntime: ContentRuntime = {
      getService: () => contentService,
      getSeoSuggestionService: () => new ArticleSeoSuggestionService(repository, client),
    }
    const authRuntime: AuthRuntime = { getConfig: () => config, getService: () => new AuthService(authRepository, JWT_SECRET) }
    app = createApp({ authRuntime, contentRuntime })
  })

  const request = (path: string, token?: string, body: unknown = input, origin = ORIGIN) => app.request(path, {
    method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json', ...(token ? { Cookie: `${ACCESS_COOKIE_NAME}=${token}` } : {}) }, body: JSON.stringify(body),
  })

  it('optimizes unsaved content and SEO independently for ADMIN and SUPER_ADMIN without Article reads', async () => {
    const content = await request('/api/v1/admin/articles/content-suggestions', adminToken)
    const seo = await request('/api/v1/admin/articles/seo-suggestions', superAdminToken, {
      ...input, titleAr: 'دليل الدراسة الجامعية', summaryAr: 'ملخص عربي واضح',
    })
    const contentBody = await content.json() as { data: { titleAr: string; bodyAr: unknown } }
    const seoBody = await seo.json() as { data: { seoTitleAr: string } }
    expect(content.status).toBe(200)
    expect(seo.status).toBe(200)
    expect(contentBody.data).toMatchObject({ titleAr: 'دليل الدراسة الجامعية', bodyAr: input.bodyAr })
    expect(seoBody.data).toMatchObject({ seoTitleAr: 'دليل الدراسة الجامعية' })
    expect({ reads, quotaCalls, contentCalls, seoCalls }).toEqual({ reads: 0, quotaCalls: 2, contentCalls: 1, seoCalls: 1 })
  })

  it('enforces authentication, trusted origin, strict input validation, and validation before quota consumption', async () => {
    await expect(request('/api/v1/admin/articles/content-suggestions')).resolves.toMatchObject({ status: 401 })
    await expect(request('/api/v1/admin/articles/content-suggestions', adminToken, input, 'https://untrusted.example')).resolves.toMatchObject({ status: 403 })
    const invalid = await request('/api/v1/admin/articles/seo-suggestions', adminToken, { ...input, unexpected: true })
    const invalidBody = await invalid.json() as { error: { code: string } }
    expect(invalid.status).toBe(400)
    expect(invalidBody.error.code).toBe('VALIDATION_ERROR')
    expect({ reads, quotaCalls, contentCalls, seoCalls }).toEqual({ reads: 0, quotaCalls: 0, contentCalls: 0, seoCalls: 0 })
  })

  it('returns an optional valid slug only for CREATE-oriented includeSlug requests', async () => {
    const createSeo = await request('/api/v1/admin/articles/seo-suggestions', adminToken, { ...input, includeSlug: true })
    const createBody = await createSeo.json() as { data: Record<string, unknown> }
    expect(createSeo.status).toBe(200)
    expect(createBody.data).toMatchObject({ slug: 'university-study-guide', seoTitleAr: 'دليل الدراسة الجامعية' })

    const editSeo = await request('/api/v1/admin/articles/seo-suggestions', adminToken, { ...input, includeSlug: false })
    const editBody = await editSeo.json() as { data: Record<string, unknown> }
    expect(editSeo.status).toBe(200)
    expect(editBody.data).not.toHaveProperty('slug')
    expect({ reads, quotaCalls, seoCalls, seoSlugRequests }).toEqual({ reads: 0, quotaCalls: 2, seoCalls: 2, seoSlugRequests: [true, false] })

    const invalid = await request('/api/v1/admin/articles/seo-suggestions', adminToken, { ...input, includeSlug: 'true' })
    expect(invalid.status).toBe(400)
    expect({ quotaCalls, seoCalls }).toEqual({ quotaCalls: 2, seoCalls: 2 })
  })

  it('uses no Gemini provider or quota for the explicit deterministic Article fallback', async () => {
    const created = await request('/api/v1/admin/articles', adminToken, {
      titleAr: 'عنوان <strong>مقال</strong>', summaryAr: 'ملخص &nbsp; واضح', slug: 'deterministic-seo-fallback',
      bodyAr: [{ type: 'paragraph', text: 'نص المقال' }], status: 'DRAFT', seoMode: 'deterministic',
    })
    const body = await created.json() as { data: Record<string, unknown> }
    expect(created.status).toBe(201)
    expect(body.data).toMatchObject({ seoTitleAr: 'عنوان مقال', seoDescriptionAr: 'ملخص واضح' })
    expect(body.data).not.toHaveProperty('seoMode')
    expect(await contentRepository.findBySlug('articles', 'deterministic-seo-fallback', false)).not.toBeNull()
    expect({ reads, quotaCalls, contentCalls, seoCalls }).toEqual({ reads: 0, quotaCalls: 0, contentCalls: 0, seoCalls: 0 })
  })
})
