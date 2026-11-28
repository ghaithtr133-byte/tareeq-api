import { describe, expect, it } from 'vitest'

import { ContentService } from '../src/content/service.js'
import { InMemoryContentRepository } from './helpers/in-memory-content-repository.js'

const ADMIN_ID = 'a4a2ec6a-c2e0-48ca-99e4-d11353120b20'
const now = new Date('2026-11-28T12:00:00.000Z')
const article = (slug: string) => ({
  titleAr: 'دليل الدراسة الجامعية', summaryAr: 'ملخص <strong>عربي</strong> واضح للدراسة الجامعية.',
  bodyAr: [{ type: 'paragraph', text: 'محتوى المقال.' }], slug, status: 'DRAFT' as const,
})

describe('Article deterministic SEO lifecycle', () => {
  it('generates clean bounded SEO on create while preserving explicit SEO values', async () => {
    const service = new ContentService(new InMemoryContentRepository(), () => now)
    const automatic = await service.create('articles', article('automatic-seo'), ADMIN_ID)
    expect(automatic).toMatchObject({ seoTitleAr: 'دليل الدراسة الجامعية', seoDescriptionAr: 'ملخص عربي واضح للدراسة الجامعية.' })

    const custom = await service.create('articles', { ...article('custom-seo'), seoTitleAr: 'عنوان مخصص', seoDescriptionAr: 'وصف مخصص' }, ADMIN_ID)
    expect(custom).toMatchObject({ seoTitleAr: 'عنوان مخصص', seoDescriptionAr: 'وصف مخصص' })

    const bounded = await service.create('articles', { ...article('bounded-seo'), titleAr: `${'د'.repeat(119)}😀عنوان`, summaryAr: `<p>${'م'.repeat(400)}</p>` }, ADMIN_ID)
    expect(String(bounded.seoTitleAr).length).toBeLessThanOrEqual(120)
    expect(String(bounded.seoTitleAr)).not.toMatch(/[\uD800-\uDBFF]$/)
    expect(String(bounded.seoDescriptionAr).length).toBeLessThanOrEqual(320)
    expect(String(bounded.seoDescriptionAr)).not.toContain('<p>')
  })

  it('regenerates recognizably derived SEO from changed sources and preserves custom or unrelated values', async () => {
    const service = new ContentService(new InMemoryContentRepository(), () => now)
    const created = await service.create('articles', article('seo-updates'), ADMIN_ID)
    const titleUpdated = await service.update('articles', created.id, { titleAr: 'دليل منح دراسية محدث' }, ADMIN_ID)
    expect(titleUpdated).toMatchObject({ seoTitleAr: 'دليل منح دراسية محدث', seoDescriptionAr: 'ملخص عربي واضح للدراسة الجامعية.' })
    const summaryUpdated = await service.update('articles', created.id, { summaryAr: 'ملخص محدث <em>وواضح</em> للمنح.' }, ADMIN_ID)
    expect(summaryUpdated).toMatchObject({ seoDescriptionAr: 'ملخص محدث وواضح للمنح.' })
    const unchanged = await service.update('articles', created.id, { bodyAr: [{ type: 'paragraph', text: 'نص محدث.' }] }, ADMIN_ID)
    expect(unchanged).toMatchObject({ seoTitleAr: 'دليل منح دراسية محدث', seoDescriptionAr: 'ملخص محدث وواضح للمنح.' })
    await service.update('articles', created.id, { seoTitleAr: 'عنوان محرر مخصص', seoDescriptionAr: 'وصف محرر مخصص' }, ADMIN_ID)
    const customPreserved = await service.update('articles', created.id, { titleAr: 'عنوان جديد', summaryAr: 'ملخص جديد' }, ADMIN_ID)
    expect(customPreserved).toMatchObject({ seoTitleAr: 'عنوان محرر مخصص', seoDescriptionAr: 'وصف محرر مخصص' })
  })

  it('fills missing legacy SEO conservatively without replacing nonmatching values', async () => {
    const repository = new InMemoryContentRepository()
    const service = new ContentService(repository, () => now)
    const legacy = await repository.create('articles', { ...article('legacy-missing-seo'), seoTitleAr: null, seoDescriptionAr: null }, {
      actorAdminId: ADMIN_ID, action: 'test.legacy.created', resourceType: 'ARTICLE', metadata: {},
    })
    const filled = await service.update('articles', legacy.id, { bodyAr: [{ type: 'paragraph', text: 'نص محدث.' }] }, ADMIN_ID)
    expect(filled).toMatchObject({ seoTitleAr: 'دليل الدراسة الجامعية', seoDescriptionAr: 'ملخص عربي واضح للدراسة الجامعية.' })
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
