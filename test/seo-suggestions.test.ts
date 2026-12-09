import { describe, expect, it, vi } from 'vitest'

import { ApiError } from '../src/shared/http.js'
import { ArticleSeoSuggestionService, GeminiApiSeoClient, buildContentSuggestionPrompt, buildSeoSuggestionPrompt, parseGeminiBodyResponse, parseGeminiContentResponse, parseGeminiSeoResponse, type ArticleSeoSuggestionRepository, type GeminiSeoClient } from '../src/content/seo-suggestions.js'

const article = { titleAr: 'دليل الدراسة', summaryAr: 'ملخص الدراسة الجامعية', bodyAr: [{ type: 'paragraph', text: 'محتوى عربي صالح للاقتراح.' }] }

const repository = (allowed = true): ArticleSeoSuggestionRepository => ({
  findArticleSeoSource: async (id) => id === 'a0000000-0000-4000-8000-000000000001' ? article : null,
  consumeGeminiDailyQuota: async () => allowed,
})

const client = (response: unknown, bodyResponse: unknown = response, contentResponse: unknown = response): GeminiSeoClient => ({
  suggest: async () => response,
  suggestBody: async () => bodyResponse,
  suggestContent: async () => contentResponse,
})

describe('ArticleSeoSuggestionService', () => {
  it('logs sanitized operation-aware diagnostics for upstream HTTP rejection without changing the public error', async () => {
    const apiKey = 'gemini-secret-must-not-appear'
    const sourceText = 'محتوى خاص يجب ألا يظهر في السجل'
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: { status: 'PERMISSION_DENIED', message: `provider-body-${apiKey}-${sourceText}` } }), { status: 403 })))
    try {
      const gemini = new GeminiApiSeoClient({ status: 'CONFIGURED', apiKey, model: 'gemini-3.5-flash-lite', dailyLimit: 100 })
      await expect(gemini.suggestContent({ titleAr: 'عنوان', summaryAr: 'ملخص', bodyAr: [{ type: 'paragraph', text: sourceText }] })).rejects.toMatchObject({ status: 502, code: 'SEO_SUGGESTION_PROVIDER_UNAVAILABLE' })
      expect(warn).toHaveBeenCalledWith('Gemini suggestion provider failure.', {
        operation: 'CONTENT', model: 'gemini-3.5-flash-lite', upstreamHttpStatus: 403,
        providerErrorStatus: 'PERMISSION_DENIED', failureCategory: 'HTTP_REJECTION',
      })
      const serialized = JSON.stringify(warn.mock.calls)
      expect(serialized).not.toContain(apiKey)
      expect(serialized).not.toContain(sourceText)
      expect(serialized).not.toContain('provider-body-')
      expect(serialized).not.toContain('generativelanguage.googleapis.com')
    } finally {
      vi.unstubAllGlobals()
      warn.mockRestore()
    }
  })

  it('classifies sanitized network, timeout, and invalid-output diagnostics by suggestion operation', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const gemini = new GeminiApiSeoClient({ status: 'CONFIGURED', apiKey: 'key-not-logged', model: 'gemini-3.5-flash-lite', dailyLimit: 100 })
    try {
      vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('network key-not-logged') }))
      await expect(gemini.suggest({ titleAr: 'عنوان', summaryAr: 'ملخص', bodyAr: 'نص' })).rejects.toMatchObject({ status: 502, code: 'SEO_SUGGESTION_PROVIDER_UNAVAILABLE' })

      vi.stubGlobal('fetch', vi.fn(async () => { throw new DOMException('timeout key-not-logged', 'AbortError') }))
      await expect(gemini.suggestBody({ titleAr: 'عنوان', summaryAr: 'ملخص', bodyAr: [{ type: 'paragraph', text: 'نص' }] })).rejects.toMatchObject({ status: 504, code: 'SEO_SUGGESTION_TIMEOUT' })

      vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ candidates: [{ finishReason: 'MAX_TOKENS', content: { parts: [{ text: '{' }] } }] }), { status: 200 })))
      await expect(gemini.suggestContent({ titleAr: 'عنوان', summaryAr: 'ملخص', bodyAr: [{ type: 'paragraph', text: 'نص' }] })).rejects.toMatchObject({ status: 502, code: 'SEO_SUGGESTION_INVALID_RESPONSE' })

      expect(warn.mock.calls.map(([, diagnostic]) => diagnostic)).toEqual(expect.arrayContaining([
        expect.objectContaining({ operation: 'SEO', failureCategory: 'NETWORK_FAILURE', upstreamHttpStatus: null, providerErrorStatus: null, exceptionType: 'TypeError' }),
        expect.objectContaining({ operation: 'BODY', failureCategory: 'TIMEOUT', upstreamHttpStatus: null, providerErrorStatus: null, exceptionType: 'AbortError' }),
        expect.objectContaining({ operation: 'CONTENT', failureCategory: 'INVALID_OUTPUT', upstreamHttpStatus: null, providerErrorStatus: null }),
      ]))
      expect(JSON.stringify(warn.mock.calls)).not.toContain('key-not-logged')
    } finally {
      vi.unstubAllGlobals()
      warn.mockRestore()
    }
  })

  it('accepts structured output across Gemini text parts', () => {
    expect(parseGeminiSeoResponse({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: '{"seoTitleAr":"عنوان"' }, { text: ',"seoDescriptionAr":"وصف صالح"}' }] } }], usageMetadata: { promptTokenCount: 12, candidatesTokenCount: 8, totalTokenCount: 20 } }, 'gemini-3.5-flash-lite')).toEqual({ seoTitleAr: 'عنوان', seoDescriptionAr: 'وصف صالح' })
  })

  it('reports truncated and schema-invalid Gemini output without raw content', () => {
    expect(() => parseGeminiSeoResponse({ candidates: [{ finishReason: 'MAX_TOKENS', content: { parts: [{ text: '{' }] } }] }, 'gemini-3.5-flash-lite')).toThrowError(ApiError)
    try { parseGeminiSeoResponse({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: '{"seoTitleAr":"عنوان","seoDescriptionAr":""}' }] } }] }, 'gemini-3.5-flash-lite') } catch (error) {
      expect(error).toMatchObject({ code: 'SEO_SUGGESTION_INVALID_RESPONSE', details: { failureCategory: 'SEO_FIELD_VALIDATION', model: 'gemini-3.5-flash-lite', validationFields: ['seoDescriptionAr'] } })
    }
  })

  it('returns validated suggestions without persisting Article changes', async () => {
    const service = new ArticleSeoSuggestionService(repository(), client({ seoTitleAr: 'دليل الدراسة الجامعية', seoDescriptionAr: 'ملخص عربي صالح لمحركات البحث عن الدراسة الجامعية.' }))
    await expect(service.suggest('a0000000-0000-4000-8000-000000000001')).resolves.toEqual({ seoTitleAr: 'دليل الدراسة الجامعية', seoDescriptionAr: 'ملخص عربي صالح لمحركات البحث عن الدراسة الجامعية.' })
  })

  it('returns a valid descriptive slug from the same one-quota unsaved SEO request', async () => {
    let providerCalls = 0
    let quotaCalls = 0
    let includeSlug: boolean | undefined
    const service = new ArticleSeoSuggestionService({
      findArticleSeoSource: async () => { throw new Error('unsaved input must not read an Article') },
      consumeGeminiDailyQuota: async () => { quotaCalls += 1; return true },
    }, {
      suggest: async (_source, options) => {
        providerCalls += 1
        includeSlug = options?.includeSlug
        return { seoTitleAr: 'دليل الدراسة الجامعية', seoDescriptionAr: 'ملخص عربي صالح', slug: ' university-study-guide ' }
      },
      suggestBody: async () => ({}), suggestContent: async () => ({}),
    })
    await expect(service.suggestSeoInput({ ...article, includeSlug: true })).resolves.toEqual({
      seoTitleAr: 'دليل الدراسة الجامعية', seoDescriptionAr: 'ملخص عربي صالح', slug: 'university-study-guide',
    })
    expect({ providerCalls, quotaCalls, includeSlug }).toEqual({ providerCalls: 1, quotaCalls: 1, includeSlug: true })
  })

  it('requests a bounded descriptive English slug only when requested', () => {
    const withSlug = buildSeoSuggestionPrompt({ titleAr: 'دليل الدراسة الجامعية', summaryAr: 'ملخص', bodyAr: 'نص' }, true)
    const seoOnly = buildSeoSuggestionPrompt({ titleAr: 'دليل الدراسة الجامعية', summaryAr: 'ملخص', bodyAr: 'نص' }, false)
    expect(withSlug).toContain('لا نقحرة')
    expect(withSlug).toContain('2 إلى 120')
    expect(withSlug).toContain('مصدراً غير موثوق')
    expect(seoOnly).not.toContain('seoDescriptionAr وslug')
  })

  it('keeps valid SEO when an optional requested slug is missing, empty, or invalid', async () => {
    for (const slug of [undefined, '', 'عنوان-بالعربية', 'UPPERCASE-SLUG', 'a', 'a'.repeat(121)]) {
      const service = new ArticleSeoSuggestionService(repository(), client({
        seoTitleAr: 'عنوان صالح', seoDescriptionAr: 'وصف صالح', ...(slug === undefined ? {} : { slug }),
      }))
      await expect(service.suggestSeoInput({ ...article, includeSlug: true })).resolves.toEqual({ seoTitleAr: 'عنوان صالح', seoDescriptionAr: 'وصف صالح' })
    }
  })

  it('keeps the existing SEO-only response when includeSlug is omitted or false', async () => {
    for (const includeSlug of [undefined, false]) {
      const service = new ArticleSeoSuggestionService(repository(), client({
        seoTitleAr: 'عنوان صالح', seoDescriptionAr: 'وصف صالح', slug: 'university-study-guide',
      }))
      await expect(service.suggestSeoInput({ ...article, ...(includeSlug === undefined ? {} : { includeSlug }) })).resolves.toEqual({ seoTitleAr: 'عنوان صالح', seoDescriptionAr: 'وصف صالح' })
    }
  })

  it('returns the Arabic internal daily-limit contract before invoking Gemini', async () => {
    let calls = 0
    const service = new ArticleSeoSuggestionService(repository(false), { suggest: async () => { calls += 1; return {} }, suggestBody: async () => ({}), suggestContent: async () => ({}) }, () => new Date('2026-11-27T12:00:00.000Z'))
    await expect(service.suggest('a0000000-0000-4000-8000-000000000001')).rejects.toMatchObject({ status: 429, code: 'GEMINI_DAILY_LIMIT_REACHED', details: { remainingRequests: 0, resetAt: '2026-11-28T00:00:00.000Z' } })
    expect(calls).toBe(0)
  })

  it('preserves the provider quota response contract without inventing a reset time', async () => {
    const service = new ArticleSeoSuggestionService(repository(), { suggest: async () => { throw new ApiError(429, 'GEMINI_PROVIDER_QUOTA_EXCEEDED', 'تم تجاوز حد مزود Gemini مؤقتاً. يرجى المحاولة لاحقاً.', { retryAfterSeconds: 30 }) }, suggestBody: async () => ({}), suggestContent: async () => ({}) })
    await expect(service.suggest('a0000000-0000-4000-8000-000000000001')).rejects.toMatchObject({ status: 429, code: 'GEMINI_PROVIDER_QUOTA_EXCEEDED', details: { retryAfterSeconds: 30 } })
  })

  it('rejects invalid Gemini output against existing Article SEO limits', async () => {
    const service = new ArticleSeoSuggestionService(repository(), client({ seoTitleAr: 'عنوان', seoDescriptionAr: '' }))
    await expect(service.suggest('a0000000-0000-4000-8000-000000000001')).rejects.toMatchObject({ status: 502, code: 'SEO_SUGGESTION_INVALID_RESPONSE' })
  })

  it('does not call Gemini when the Article does not exist', async () => {
    let calls = 0
    const service = new ArticleSeoSuggestionService(repository(), { suggest: async () => { calls += 1; return {} }, suggestBody: async () => ({}), suggestContent: async () => ({}) })
    await expect(service.suggest('b0000000-0000-4000-8000-000000000001')).rejects.toMatchObject({ status: 404, code: 'CONTENT_NOT_FOUND' })
    expect(calls).toBe(0)
  })

  it('accepts a complete structured body suggestion and preserves source links without saving', async () => {
    const linkedArticle = { ...article, bodyAr: [{ type: 'paragraph', text: 'راجع https://example.edu/admissions للحصول على التفاصيل. ![الحرم](/media/campus.jpg)' }] }
    const linkedRepository: ArticleSeoSuggestionRepository = { ...repository(), findArticleSeoSource: async () => linkedArticle }
    const service = new ArticleSeoSuggestionService(linkedRepository, client({}, { bodyAr: [{ type: 'heading2', text: 'متطلبات القبول' }, { type: 'paragraph', text: 'راجع https://example.edu/admissions للحصول على التفاصيل. ![الحرم](/media/campus.jpg)' }] }))
    await expect(service.suggestBody('a0000000-0000-4000-8000-000000000001')).resolves.toEqual({ bodyAr: [{ type: 'heading2', text: 'متطلبات القبول' }, { type: 'paragraph', text: 'راجع https://example.edu/admissions للحصول على التفاصيل. ![الحرم](/media/campus.jpg)' }] })
  })

  it('rejects truncated, malformed, or link-lossy body suggestions without returning partial rich text', async () => {
    expect(() => parseGeminiBodyResponse({ candidates: [{ finishReason: 'MAX_TOKENS', content: { parts: [{ text: '{' }] } }] }, 'gemini-3.5-flash-lite')).toThrowError(ApiError)
    const linkedArticle = { ...article, bodyAr: [{ type: 'paragraph', text: 'راجع https://example.edu/admissions للحصول على التفاصيل.' }] }
    const linkedRepository: ArticleSeoSuggestionRepository = { ...repository(), findArticleSeoSource: async () => linkedArticle }
    const service = new ArticleSeoSuggestionService(linkedRepository, client({}, { bodyAr: [{ type: 'paragraph', text: 'راجع التفاصيل على الموقع الرسمي.' }] }))
    await expect(service.suggestBody('a0000000-0000-4000-8000-000000000001')).rejects.toMatchObject({ status: 502, code: 'SEO_SUGGESTION_INVALID_RESPONSE', details: { failureCategory: 'PRESERVED_LINK_OR_MEDIA_MISSING' } })
  })

  it('rejects oversized source bodies before consuming quota or calling Gemini', async () => {
    let quotaCalls = 0
    let clientCalls = 0
    const oversizedRepository: ArticleSeoSuggestionRepository = {
      findArticleSeoSource: async () => ({ ...article, bodyAr: Array.from({ length: 3 }, () => ({ type: 'paragraph', text: 'ا'.repeat(9_000) })) }),
      consumeGeminiDailyQuota: async () => { quotaCalls += 1; return true },
    }
    const service = new ArticleSeoSuggestionService(oversizedRepository, { suggest: async () => ({}), suggestBody: async () => { clientCalls += 1; return {} }, suggestContent: async () => ({}) })
    await expect(service.suggestBody('a0000000-0000-4000-8000-000000000001')).rejects.toMatchObject({ status: 413, code: 'BODY_SUGGESTION_SOURCE_TOO_LARGE' })
    expect(quotaCalls).toBe(0)
    expect(clientCalls).toBe(0)
  })

  it('returns one validated unified title, summary, and body suggestion without persisting', async () => {
    const linkedArticle = { ...article, bodyAr: [{ type: 'paragraph', text: 'اول شي لازم تدور عالمنح اللي بتناسب دراستك وتشوف شو بدهم منك. راجع https://example.edu/admissions' }] }
    const linkedRepository: ArticleSeoSuggestionRepository = { ...repository(), findArticleSeoSource: async () => linkedArticle }
    const expected = { titleAr: 'دليل الدراسة الجامعية', summaryAr: 'ملخص عربي واضح للدراسة الجامعية.', bodyAr: [{ type: 'heading2', text: 'متطلبات القبول' }, { type: 'paragraph', text: 'ابدأ بالبحث عن المنح الدراسية التي تتناسب مع مجال دراستك، واطّلع على شروط القبول ومتطلبات التقديم. راجع https://example.edu/admissions' }] }
    const service = new ArticleSeoSuggestionService(linkedRepository, client({}, {}, expected))
    await expect(service.suggestContent('a0000000-0000-4000-8000-000000000001')).resolves.toEqual(expected)
    expect(expected.bodyAr[1]?.text).not.toBe(linkedArticle.bodyAr[0]?.text)
  })

  it('instructs Gemini to rewrite weak wording while preserving facts and references, not wording verbatim', () => {
    const prompt = buildContentSuggestionPrompt({ titleAr: 'عنوان', summaryAr: 'ملخص', bodyAr: [{ type: 'paragraph', text: 'اول شي لازم تدور عالمنح.' }] })
    expect(prompt).toContain('عربية فصحى طبيعية ومهنية')
    expect(prompt).toContain('الأخطاء الإملائية والنحوية وعلامات الترقيم')
    expect(prompt).toContain('دون حشو')
    expect(prompt).toContain('لا يعني نسخ الصياغة الأصلية حرفياً')
    expect(prompt).toContain('حافظ حرفياً على جميع الروابط')
  })

  it('rejects truncated or invalid unified suggestions without returning partial fields', async () => {
    expect(() => parseGeminiContentResponse({ candidates: [{ finishReason: 'MAX_TOKENS', content: { parts: [{ text: '{"titleAr":"عنوان"' }] } }] }, 'gemini-3.5-flash-lite')).toThrowError(ApiError)
    const service = new ArticleSeoSuggestionService(repository(), client({}, {}, { titleAr: '', summaryAr: 'ملخص', bodyAr: [{ type: 'paragraph', text: 'نص' }] }))
    await expect(service.suggestContent('a0000000-0000-4000-8000-000000000001')).rejects.toMatchObject({ status: 502, code: 'SEO_SUGGESTION_INVALID_RESPONSE', details: { failureCategory: 'CONTENT_FIELD_VALIDATION', validationFields: ['titleAr'] } })
  })

  it('rejects oversized unsaved content before quota consumption or a provider call', async () => {
    let quotaCalls = 0
    let providerCalls = 0
    const service = new ArticleSeoSuggestionService({
      findArticleSeoSource: async () => { throw new Error('unsaved input must not read an Article') },
      consumeGeminiDailyQuota: async () => { quotaCalls += 1; return true },
    }, {
      suggest: async () => ({}), suggestBody: async () => ({}), suggestContent: async () => { providerCalls += 1; return {} },
    })
    await expect(service.suggestContentInput({ titleAr: 'عنوان', summaryAr: 'ملخص', bodyAr: Array.from({ length: 4 }, () => ({ type: 'paragraph', text: 'ا'.repeat(9_000) })) })).rejects.toMatchObject({ status: 413, code: 'CONTENT_SUGGESTION_SOURCE_TOO_LARGE' })
    expect({ quotaCalls, providerCalls }).toEqual({ quotaCalls: 0, providerCalls: 0 })
  })
})
