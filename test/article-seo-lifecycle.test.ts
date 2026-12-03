import { describe, expect, it } from 'vitest'

import { ContentService } from '../src/content/service.js'
import { InMemoryContentRepository } from './helpers/in-memory-content-repository.js'

const ADMIN_ID = 'a4a2ec6a-c2e0-48ca-99e4-d11353120b20'
const now = new Date('2026-11-28T12:00:00.000Z')
const article = (slug: string) => ({
  titleAr: 'دليل الدراسة الجامعية', summaryAr: 'ملخص <strong>عربي</strong> واضح للدراسة الجامعية.',
  bodyAr: [{ type: 'paragraph', text: 'محتوى المقال.' }], slug, status: 'DRAFT' as const,
})

describe('Article explicit SEO lifecycle', () => {
  it('derives clean bounded SEO only for an explicit deterministic CREATE and never persists the mode', async () => {
    const service = new ContentService(new InMemoryContentRepository(), () => now)
    const omitted = await service.create('articles', article('omitted-seo'), ADMIN_ID)
    expect(omitted).not.toHaveProperty('seoTitleAr')
    expect(omitted).not.toHaveProperty('seoDescriptionAr')

    const custom = await service.create('articles', { ...article('custom-seo'), seoTitleAr: 'عنوان مخصص', seoDescriptionAr: 'وصف مخصص' }, ADMIN_ID)
    expect(custom).toMatchObject({ seoTitleAr: 'عنوان مخصص', seoDescriptionAr: 'وصف مخصص' })

    const deterministic = await service.create('articles', {
      ...article('deterministic-seo'),
      titleAr: `${'د'.repeat(119)}😀عنوان`,
      summaryAr: `<p>${'م'.repeat(400)}&nbsp; وصف</p>`,
      seoMode: 'deterministic',
    }, ADMIN_ID)
    expect(String(deterministic.seoTitleAr).length).toBeLessThanOrEqual(120)
    expect(String(deterministic.seoTitleAr)).not.toMatch(/[\uD800-\uDBFF]$/)
    expect(String(deterministic.seoDescriptionAr).length).toBeLessThanOrEqual(320)
    expect(String(deterministic.seoDescriptionAr)).not.toContain('<p>')
    expect(deterministic).not.toHaveProperty('seoMode')
  })

  it('replaces custom or AI SEO only for an explicit deterministic PATCH using the final merged source', async () => {
    const service = new ContentService(new InMemoryContentRepository(), () => now)
    const created = await service.create('articles', {
      ...article('seo-updates'), seoTitleAr: 'عنوان مخصص سابق', seoDescriptionAr: 'وصف مخصص سابق',
    }, ADMIN_ID)
    const titleUpdated = await service.update('articles', created.id, { titleAr: 'دليل منح دراسية محدث' }, ADMIN_ID)
    expect(titleUpdated).toMatchObject({ seoTitleAr: 'عنوان مخصص سابق', seoDescriptionAr: 'وصف مخصص سابق' })
    const bodyUpdated = await service.update('articles', created.id, { bodyAr: [{ type: 'paragraph', text: 'نص محدث.' }] }, ADMIN_ID)
    expect(bodyUpdated).toMatchObject({ seoTitleAr: 'عنوان مخصص سابق', seoDescriptionAr: 'وصف مخصص سابق' })
    const finalSeo = await service.update('articles', created.id, {
      titleAr: 'عنوان نهائي <strong>منظم</strong>', summaryAr: 'ملخص نهائي &nbsp; واضح', seoMode: 'deterministic',
    }, ADMIN_ID)
    expect(finalSeo).toMatchObject({ seoTitleAr: 'عنوان نهائي منظم', seoDescriptionAr: 'ملخص نهائي واضح' })
    expect(finalSeo).not.toHaveProperty('seoMode')

    const bodyOnly = await service.update('articles', created.id, {
      bodyAr: [{ type: 'paragraph', text: 'نص محدث ثان.' }], seoMode: 'deterministic',
    }, ADMIN_ID)
    expect(bodyOnly).toMatchObject({ seoTitleAr: 'عنوان نهائي منظم', seoDescriptionAr: 'ملخص نهائي واضح' })
  })

  it('preserves null legacy SEO when a normal Article update omits it', async () => {
    const repository = new InMemoryContentRepository()
    const service = new ContentService(repository, () => now)
    const legacy = await repository.create('articles', { ...article('legacy-missing-seo'), seoTitleAr: null, seoDescriptionAr: null }, {
      actorAdminId: ADMIN_ID, action: 'test.legacy.created', resourceType: 'ARTICLE', metadata: {},
    })
    const unchanged = await service.update('articles', legacy.id, { bodyAr: [{ type: 'paragraph', text: 'نص محدث.' }] }, ADMIN_ID)
    expect(unchanged).toMatchObject({ seoTitleAr: null, seoDescriptionAr: null })
  })

  it('allows draft slug changes but rejects any different slug after first publication, including combined status changes', async () => {
    const service = new ContentService(new InMemoryContentRepository(), () => now)
    const created = await service.create('articles', article('draft-slug'), ADMIN_ID)
    const renamedDraft = await service.update('articles', created.id, { slug: 'draft-slug-renamed' }, ADMIN_ID)
    expect(renamedDraft.slug).toBe('draft-slug-renamed')
    const published = await service.update('articles', created.id, { status: 'PUBLISHED' }, ADMIN_ID)
    await expect(service.update('articles', created.id, { slug: published.slug }, ADMIN_ID)).resolves.toMatchObject({ slug: published.slug })
    await service.update('articles', created.id, { status: 'DRAFT' }, ADMIN_ID)
    await expect(service.update('articles', created.id, { slug: 'previously-published-draft-change' }, ADMIN_ID)).rejects.toMatchObject({ status: 409, code: 'PUBLISHED_SLUG_IMMUTABLE' })
    await service.update('articles', created.id, { status: 'ARCHIVED' }, ADMIN_ID)
    await expect(service.update('articles', created.id, { slug: 'archived-slug-change' }, ADMIN_ID)).rejects.toMatchObject({ status: 409, code: 'PUBLISHED_SLUG_IMMUTABLE' })
    await expect(service.update('articles', created.id, { status: 'DRAFT', slug: 'combined-bypass' }, ADMIN_ID)).rejects.toMatchObject({ status: 409, code: 'PUBLISHED_SLUG_IMMUTABLE' })
  })
})
