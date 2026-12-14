import { OpenAPIHono, z } from '@hono/zod-openapi'

import { requireAuthentication, requireRole } from '../auth/middleware.js'
import type { AuthRuntime } from '../auth/runtime.js'
import {
  authCors,
  publicReadCors,
  requireTrustedOrigin,
} from '../auth/security.js'
import type { AuthEnv } from '../auth/types.js'
import { ApiError, errorResponseSchema, successEnvelopeSchema, successResponse } from '../shared/http.js'
import type { ContentRuntime } from './runtime.js'
import { articleBodySuggestionSchema, articleContentSuggestionSchema, articleOptimizationInputSchema, articleSeoSuggestionInputSchema, articleSeoSuggestionResponseSchema, articleSeoSuggestionSchema } from './seo-suggestions.js'
import {
  adminQuerySchemas,
  contentCreateSchemas,
  contentErrorResponses,
  contentPatchSchemas,
  contentDeleteResponseSchema,
  hardDeleteConfirmationSchema,
  deletionImpactSchema,
  entityResponseSchema,
  listResponseSchema,
  publicQuerySchemas,
  contentReorderSchema,
  contentReorderResponseSchema,
  scholarshipOptionQuerySchema,
  adminScholarshipOptionQuerySchema,
  scholarshipOptionCreateSchema,
  scholarshipOptionUpdateSchema,
  scholarshipOptionListResponseSchema,
  scholarshipOptionResponseSchema,
  slugParamSchema,
  uuidParamSchema,
} from './schemas.js'
import { contentResources } from './types.js'
import type {
  ContentListQuery,
  ContentResource,
  ContentWriteData,
} from './types.js'

const metadata: Record<ContentResource, {
  publicTag: string
  adminTag: string
  singular: string
  article: 'a' | 'an'
}> = {
  countries: { publicTag: 'Public — Countries', adminTag: 'Admin — Countries', singular: 'country', article: 'a' },
  universities: { publicTag: 'Public — Universities', adminTag: 'Admin — Universities', singular: 'university', article: 'a' },
  scholarships: { publicTag: 'Public — Scholarships', adminTag: 'Admin — Scholarships', singular: 'scholarship', article: 'a' },
  services: { publicTag: 'Public — Services', adminTag: 'Admin — Services', singular: 'service', article: 'a' },
  articles: { publicTag: 'Public — Articles', adminTag: 'Admin — Articles', singular: 'article', article: 'an' },
}

const createExamples: Record<ContentResource, Record<string, unknown>> = {
  countries: {
    nameAr: 'ألمانيا', slug: 'germany', introductionAr: 'مقدمة عن الدراسة في ألمانيا',
    detailsAr: 'تفاصيل الدراسة والمعيشة', status: 'DRAFT',
  },
  universities: {
    nameAr: 'جامعة برلين', officialName: 'Berlin University', slug: 'berlin-university',
    countryId: 'b2b21ee5-f955-46ca-972f-6b6b81aa4a3d', cityAr: 'برلين',
    cityId: null, universityType: null,
    overviewAr: 'نظرة عامة أكاديمية', status: 'DRAFT',
  },
  scholarships: {
    titleAr: 'منحة الدراسات العليا', slug: 'graduate-scholarship', studyLevel: 'MASTERS',
    fundingType: 'FULL', requirementsAr: 'متطلبات التقديم', descriptionAr: 'تفاصيل المنحة',
    status: 'DRAFT',
  },
  services: {
    titleAr: 'الاستشارة الجامعية', slug: 'university-consulting', summaryAr: 'ملخص الخدمة',
    descriptionAr: 'تفاصيل الخدمة', status: 'DRAFT',
  },
  articles: {
    titleAr: 'دليل الدراسة', slug: 'study-guide', summaryAr: 'ملخص المقال',
    bodyAr: [{ type: 'paragraph', text: 'محتوى المقال كنص منظم وآمن.' }],
    scholarshipIds: ['9f414dec-fcbc-49dd-994f-086d2ef40e1f'], status: 'DRAFT',
  },
}

const exampleId = 'b2b21ee5-f955-46ca-972f-6b6b81aa4a3d'
const exampleCountryId = '9879d0a4-9b7e-48d1-850a-da51be9de671'
const exampleUniversityId = '88008b68-b698-4725-93e9-801537e7797c'
const exampleScholarshipId = '9f414dec-fcbc-49dd-994f-086d2ef40e1f'
const exampleDates = {
  status: 'PUBLISHED',
  publishedAt: '2026-10-19T12:00:00.000Z',
  createdAt: '2026-10-19T11:00:00.000Z',
  updatedAt: '2026-10-19T12:00:00.000Z',
}

const adminEntityExamples: Record<ContentResource, Record<string, unknown>> = {
  countries: {
    id: exampleCountryId, nameAr: 'ألمانيا', nameEn: 'Germany', slug: 'germany',
    introductionAr: 'مقدمة عن الدراسة في ألمانيا', introductionEn: null,
    detailsAr: 'تفاصيل الدراسة والمعيشة', detailsEn: null,
    imageUrl: null, imageAltAr: null, imageAltEn: null, countryCode: null,
    featured: true, featuredAt: '2026-10-20T12:00:00.000Z', seoTitleAr: null, seoDescriptionAr: null,
    ...exampleDates,
  },
  universities: {
    id: exampleUniversityId, nameAr: 'جامعة تجريبية', nameEn: 'Example University',
    officialName: 'Example University', slug: 'example-university', countryId: exampleCountryId,
    cityId: null, universityType: null, cityAr: 'مدينة تجريبية', cityEn: 'Example City', overviewAr: 'نظرة عامة أكاديمية',
    overviewEn: null, officialWebsite: 'https://example.edu', imageUrl: null,
    imageAltAr: null, imageAltEn: null, logoUrl: null, logoAltAr: null, logoAltEn: null, featured: false, featuredAt: null,
    seoTitleAr: null, seoDescriptionAr: null,
    country: { id: exampleCountryId, slug: 'germany', nameAr: 'ألمانيا', nameEn: 'Germany', countryCode: 'DE' },
    ...exampleDates,
  },
  scholarships: {
    id: exampleScholarshipId, titleAr: 'منحة تجريبية', titleEn: 'Example Scholarship',
    slug: 'example-scholarship', countryId: exampleCountryId, universityId: exampleUniversityId,
    studyLevel: 'MASTERS', fundingType: 'FULL', requirementsAr: 'متطلبات التقديم',
    requirementsEn: null, descriptionAr: 'تفاصيل المنحة', descriptionEn: null,
    imageUrl: null, imageAltAr: null, imageAltEn: null,
    verifiedDeadline: '2027-01-31T23:59:59.000Z', officialSourceUrl: 'https://example.edu/scholarship',
    applicationStatus: 'OPEN', effectiveApplicationStatus: 'OPEN', featured: true, featuredAt: '2026-10-20T12:00:00.000Z',
    seoTitleAr: null, seoDescriptionAr: null,
    country: { id: exampleCountryId, slug: 'germany', nameAr: 'ألمانيا', countryCode: 'DE' },
    university: { id: exampleUniversityId, slug: 'example-university', nameAr: 'جامعة تجريبية' },
    ...exampleDates,
  },
  services: {
    id: exampleId, titleAr: 'الاستشارة الجامعية', titleEn: null,
    slug: 'university-consulting', summaryAr: 'ملخص الخدمة', summaryEn: null,
    descriptionAr: 'تفاصيل الخدمة', descriptionEn: null, imageUrl: null,
    imageAltAr: null, imageAltEn: null, featured: true, featuredAt: '2026-10-20T12:00:00.000Z',
    seoTitleAr: null, seoDescriptionAr: null, ...exampleDates,
  },
  articles: {
    id: exampleId, titleAr: 'دليل الدراسة', titleEn: null, slug: 'study-guide',
    summaryAr: 'ملخص المقال', summaryEn: null,
    bodyAr: [{ type: 'paragraph', text: 'محتوى المقال كنص منظم وآمن.' }], bodyEn: null,
    coverImageUrl: null, coverImageAltAr: null, coverImageAltEn: null,
    countryId: exampleCountryId, universityId: null, scholarshipId: null,
    scholarshipIds: [exampleScholarshipId],
    relatedScholarships: [{
      id: exampleScholarshipId, slug: 'example-scholarship', titleAr: 'منحة تجريبية',
      imageUrl: null, country: { id: exampleCountryId, slug: 'germany', nameAr: 'ألمانيا' },
      effectiveApplicationStatus: 'OPEN',
    }],
    featured: true, featuredAt: '2026-10-20T12:00:00.000Z', seoTitleAr: 'دليل الدراسة', seoDescriptionAr: 'ملخص المقال',
    country: { id: exampleCountryId, slug: 'germany', nameAr: 'ألمانيا', countryCode: 'DE' },
    ...exampleDates,
  },
}

const publicEntityExample = (resource: ContentResource) => {
  const example = { ...adminEntityExamples[resource] }
  delete example.status
  delete example.createdAt
  delete example.updatedAt
  delete example.scholarship
  delete example.scholarshipIds
  return example
}

const validationError = (issues: z.core.$ZodIssue[]) => {
  const fields: Record<string, string[]> = {}
  for (const issue of issues) {
    const field = issue.path.length > 0 ? issue.path.join('.') : '_request'
    ;(fields[field] ??= []).push(issue.message)
  }
  return new ApiError(400, 'VALIDATION_ERROR', 'The request contains invalid fields.', {
    fields,
  })
}

const parse = <T>(schema: z.ZodType<T>, value: unknown): T => {
  const result = schema.safeParse(value)
  if (!result.success) throw validationError(result.error.issues)
  return result.data
}

const queryObject = (url: string) =>
  Object.fromEntries(new URL(url).searchParams.entries())

const readJson = async (request: Request) => {
  if (!request.headers.get('content-type')?.toLowerCase().includes('application/json')) {
    throw new ApiError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Content-Type must be application/json.')
  }
  try {
    return await request.json()
  } catch {
    throw new ApiError(400, 'VALIDATION_ERROR', 'The request body must contain valid JSON.', {
      fields: { _request: ['Provide a valid JSON request body.'] },
    })
  }
}

const successContent = (schema: z.ZodType, example: unknown) => ({
  'application/json': { schema, example },
})

const deletionConflictSchema = z.object({
  success: z.literal(false),
  error: z.object({
    code: z.enum(['DELETE_REQUIRES_CONFIRMATION', 'DELETE_BLOCKED']),
    message: z.string(),
    details: z.object({
      impact: deletionImpactSchema,
      confirmation: z.object({ challengeId: z.uuid(), expiresAt: z.iso.datetime({ offset: true }) }).optional(),
    }),
  }),
})
const deletionConflictExample = (code: 'DELETE_REQUIRES_CONFIRMATION' | 'DELETE_BLOCKED', outcome: 'REQUIRES_CONFIRMATION' | 'BLOCKED') => ({
  success: false,
  error: {
    code,
    message: outcome === 'BLOCKED' ? 'Deletion is blocked by protected or unverifiable dependencies.' : 'Deletion would affect related records or published content.',
    details: {
      impact: {
      target: { resource: 'scholarships', id: exampleScholarshipId, slug: 'example-scholarship', status: 'DRAFT' },
      outcome,
      items: [{ resourceType: outcome === 'BLOCKED' ? 'STUDENT_APPLICATION' : 'SCHOLARSHIP_DETAIL_ITEM', effect: outcome === 'BLOCKED' ? 'BLOCK' : 'DELETE', count: 1, relationshipPath: outcome === 'BLOCKED' ? 'scholarship.studentApplications' : 'scholarship.detailItems', sampleIds: ['20000000-0000-4000-8000-000000000001'], code: outcome === 'BLOCKED' ? 'STUDENT_APPLICATION_HISTORY_PROTECTED' : 'SCHOLARSHIP_DETAILS_EXPLICIT_DELETE', canConfirm: outcome !== 'BLOCKED', blocked: outcome === 'BLOCKED' }],
      },
      ...(outcome === 'REQUIRES_CONFIRMATION' ? { confirmation: { challengeId: exampleId, expiresAt: '2026-11-11T12:05:00.000Z' } } : {}),
    },
  },
})
const deletionConflictContent = () => ({
  'application/json': {
    schema: deletionConflictSchema,
    example: deletionConflictExample('DELETE_REQUIRES_CONFIRMATION', 'REQUIRES_CONFIRMATION'),
    examples: {
      confirmation: { value: deletionConflictExample('DELETE_REQUIRES_CONFIRMATION', 'REQUIRES_CONFIRMATION') },
      blocked: { value: deletionConflictExample('DELETE_BLOCKED', 'BLOCKED') },
    },
  },
})

const registerDocumentation = (
  routes: OpenAPIHono<AuthEnv>,
  resource: ContentResource,
) => {
  const names = metadata[resource]
  const listExample = {
    success: true,
    data: { items: [], pagination: { page: 1, limit: 12, total: 0, totalPages: 0 } },
  }
  const patchMediaDescription = {
    countries: 'PATCH imageUrl and overviewImageUrl accept null to clear only their stored references; alternative text and external assets are unchanged.',
    universities: 'PATCH imageUrl and logoUrl accept null to clear only their stored references; alternative text and external assets are unchanged.',
    scholarships: 'PATCH imageUrl accepts null to clear only its stored reference; alternative text and external assets are unchanged.',
    services: 'PATCH imageUrl accepts null to clear only its stored reference; alternative text and external assets are unchanged.',
    articles: 'PATCH coverImageUrl accepts null to clear only its stored reference; cover alternative text and external assets are unchanged.',
  }[resource]
  routes.openAPIRegistry.registerPath({
    method: 'get',
    path: `/${resource}`,
    tags: [names.publicTag],
    summary: `List published ${resource}`,
    description: resource === 'universities'
      ? 'Public collection. Returns PUBLISHED Universities only. Omitted sorting is createdAt DESC then ID. featured=true without an explicit sort uses featuredAt DESC (NULL legacy timestamps last), then createdAt DESC and ID. excludeIds is applied before sorting and pagination so a featured carousel can safely exclude its already-rendered IDs. Explicit newest and name sorts remain compatible. Existing filters remain compatible; optional Major, Study Level, and Teaching Language filters must match the same PUBLISHED UniversityProgram, while normalized City and University Type apply at University level.'
      : resource === 'countries'
        ? 'ADMIN or SUPER_ADMIN only. New records default to DRAFT unless a valid PUBLISHED state is explicitly requested. imageUrl and imageAltAr remain optional for DRAFT Countries; creating a PUBLISHED Country requires at least one of them. Any supplied field must satisfy its own schema validation.'
      : resource === 'scholarships'
        ? 'Public collection. Returns PUBLISHED Scholarships with authoritative effective OPEN/CLOSED filtering. Omitted sorting is createdAt DESC then ID. featured=true without an explicit sort uses featuredAt DESC (NULL legacy timestamps last), then createdAt DESC and ID; limit=5 returns the five most recently featured matching records. excludeIds is applied before sorting and pagination so a featured carousel can safely exclude its already-rendered IDs. Explicit newest and deadline sorts remain compatible. Existing Scholarship filters keep their meanings. Optional universitySearch, universityCountry, universityMajor, universityStudyLevel, universityLanguage, universityCity, universityType, and universityFeatured filters require an associated PUBLISHED University; Program filters must match the same PUBLISHED UniversityProgram across the complete University result set.'
        : resource === 'articles'
          ? 'Public collection. Returns PUBLISHED records only. Omitted sorting is createdAt DESC then ID; featured=true without an explicit sort uses featuredAt DESC (NULL legacy timestamps last), then createdAt DESC and ID. excludeIds is applied before sorting and pagination; explicit newest sorting remains available.'
          : 'Public collection. Returns PUBLISHED records only with validated pagination and documented filters. Omitted sorting is createdAt DESC then ID; featured=true without an explicit sort uses featuredAt DESC (NULL legacy timestamps last), then createdAt DESC and ID. Country and Service retain manual as an explicit legacy optional sort only; it is never the default. excludeIds is applied before sorting and pagination.',
    request: { query: publicQuerySchemas[resource] },
    responses: {
      200: { description: `Published ${resource}.`, content: successContent(listResponseSchema(resource), listExample) },
      400: contentErrorResponses[400],
    },
  })
  routes.openAPIRegistry.registerPath({
    method: 'get',
    path: `/${resource}/{slug}`,
    tags: [names.publicTag],
    summary: `Get a published ${names.singular}`,
    description: resource === 'articles'
      ? 'Looks up one PUBLISHED Article by its stable public slug. relatedScholarships contains only PUBLISHED Scholarships in the Admin-selected order, including authoritative effective application status; legacy scholarshipId remains compatible.'
      : 'Looks up one PUBLISHED record by its stable public slug.',
    request: { params: slugParamSchema },
    responses: {
      200: { description: `Published ${names.singular}.`, content: successContent(entityResponseSchema(resource), { success: true, data: publicEntityExample(resource) }) },
      400: contentErrorResponses[400],
      404: contentErrorResponses[404],
    },
  })
  routes.openAPIRegistry.registerPath({
    method: 'get',
    path: `/admin/${resource}`,
    tags: [names.adminTag],
    summary: `List ${resource} for administration`,
    description: 'ADMIN or SUPER_ADMIN only. Includes draft, published, and archived records and supports publication-status filtering. sortBy with optional sortOrder (default asc) takes precedence over legacy sort and featured ordering, applies before pagination, and uses ID ascending as a deterministic tie-breaker; nullable verifiedDeadline sorts last in either direction. Without sortBy, legacy sort values remain unchanged. With featured=true and no explicit sort, records are ordered by featuredAt DESC with NULL legacy timestamps last, then createdAt DESC and ID; all other omitted-sort lists use createdAt DESC then ID.',
    security: [{ accessCookie: [] }],
    request: { query: adminQuerySchemas[resource] },
    responses: {
      200: { description: `Administrative ${resource} collection.`, content: successContent(listResponseSchema(resource, true), listExample) },
      400: contentErrorResponses[400], 401: contentErrorResponses[401], 403: contentErrorResponses[403],
    },
  })
  routes.openAPIRegistry.registerPath({
    method: 'get',
    path: `/admin/${resource}/{id}`,
    tags: [names.adminTag],
    summary: `Get ${names.article} ${names.singular} for administration`,
    description: resource === 'articles'
      ? 'ADMIN or SUPER_ADMIN only. Uses the UUID identifier and includes editable publication fields plus the ordered scholarshipIds association set. Legacy scholarshipId mirrors the first selected ID.'
      : 'ADMIN or SUPER_ADMIN only. Uses the UUID identifier and includes editable publication fields.',
    security: [{ accessCookie: [] }],
    request: { params: uuidParamSchema },
    responses: {
      200: { description: `Administrative ${names.singular}.`, content: successContent(entityResponseSchema(resource, true), { success: true, data: adminEntityExamples[resource] }) },
      400: contentErrorResponses[400], 401: contentErrorResponses[401], 403: contentErrorResponses[403], 404: contentErrorResponses[404],
    },
  })
  routes.openAPIRegistry.registerPath({
    method: 'post',
    path: `/admin/${resource}`,
    tags: [names.adminTag],
    summary: `Create ${names.article} ${names.singular}`,
    description: resource === 'articles'
      ? 'ADMIN or SUPER_ADMIN only. New Articles accept an ordered, duplicate-free scholarshipIds array. If both fields are supplied, legacy scholarshipId must equal the first array item. New records default to DRAFT. Submit validated final seoTitleAr and seoDescriptionAr explicitly after successful Gemini SEO generation, or omit them to retain null metadata. Only after an explicit Frontend fallback choice, seoMode: deterministic derives both locally from titleAr and summaryAr without calling Gemini; it cannot be combined with explicit SEO fields.'
      : resource === 'countries'
        ? 'ADMIN or SUPER_ADMIN only. Every omitted field, including status, preserves its persisted value. Supports explicit publication transitions; the first publication timestamp and any previously published slug are preserved. Moving a DRAFT or ARCHIVED Country to PUBLISHED requires at least one of the final merged imageUrl or imageAltAr. When both are absent, the response is PUBLICATION_REQUIREMENTS_NOT_MET. Ordinary updates to an already PUBLISHED Country do not reapply this transition-only requirement.'
      : resource === 'scholarships'
        ? 'ADMIN or SUPER_ADMIN only. New records default to DRAFT unless a valid PUBLISHED state is explicitly requested. A non-empty Arabic summaryAr is required when creating a PUBLISHED record; officialSourceUrl is optional for both DRAFT and PUBLISHED Scholarships, but supplied non-null values must be valid HTTP(S) URLs.'
      : resource === 'universities'
        ? 'ADMIN or SUPER_ADMIN only. New records default to DRAFT unless a valid PUBLISHED state is explicitly requested. A non-empty Arabic summaryAr is required when creating a PUBLISHED record; it remains optional for DRAFT records.'
      : 'ADMIN or SUPER_ADMIN only. New records default to DRAFT unless a valid PUBLISHED state is explicitly requested.',
    security: [{ accessCookie: [] }],
    request: { body: { required: true, content: { 'application/json': { schema: contentCreateSchemas[resource], example: createExamples[resource] } } } },
    responses: {
      201: { description: `${names.singular} created.`, content: successContent(entityResponseSchema(resource, true), { success: true, data: adminEntityExamples[resource] }) },
      400: contentErrorResponses[400],
      401: contentErrorResponses[401],
      403: contentErrorResponses[403],
      409: contentErrorResponses[409],
      415: contentErrorResponses[415],
    },
  })
  routes.openAPIRegistry.registerPath({
    method: 'patch',
    path: `/admin/${resource}/{id}`,
    tags: [names.adminTag],
    summary: `Update ${names.article} ${names.singular}`,
    description: resource === 'articles'
      ? `ADMIN or SUPER_ADMIN only. ${patchMediaDescription} Every omitted field, including status and SEO metadata, preserves its persisted value. Omitted scholarship association fields preserve links; scholarshipIds replaces them in order, [] clears them, and legacy scholarshipId alone maps to zero or one link. The Backend never invokes Gemini during PATCH. The Frontend normally submits explicitly chosen final seoTitleAr and seoDescriptionAr in the same qualifying PATCH; unrelated updates omit SEO fields. Only after an explicit fallback choice, seoMode: deterministic derives and replaces both values from the final merged titleAr and summaryAr without calling Gemini; it cannot be combined with explicit SEO fields. A slug may change only before first publication; any Article with a persisted first-publication timestamp rejects a different slug, even when currently DRAFT or ARCHIVED.`
      : resource === 'scholarships'
        ? `ADMIN or SUPER_ADMIN only. ${patchMediaDescription} Every omitted field, including status and officialSourceUrl, preserves its persisted value. Supports explicit publication transitions; the first publication timestamp and any previously published slug are preserved. Moving a DRAFT or ARCHIVED record to PUBLISHED requires a non-empty Arabic summaryAr. officialSourceUrl is optional for published Scholarships and may be cleared with null; supplied non-null values must be valid HTTP(S) URLs. Existing PUBLISHED legacy records without a summary remain editable until a later publication transition.`
      : resource === 'universities'
        ? `ADMIN or SUPER_ADMIN only. ${patchMediaDescription} Every omitted field, including status, preserves its persisted value. Supports explicit publication transitions; the first publication timestamp and any previously published slug are preserved. Moving a DRAFT or ARCHIVED record to PUBLISHED requires a non-empty Arabic summaryAr. Existing PUBLISHED legacy records without one remain editable until a later publication transition.`
      : `ADMIN or SUPER_ADMIN only. ${patchMediaDescription} Every omitted field, including status, preserves its persisted value. Supports explicit publication transitions; the first publication timestamp and any previously published slug are preserved.`,
    security: [{ accessCookie: [] }],
    request: {
      params: uuidParamSchema,
      body: { required: true, content: { 'application/json': { schema: contentPatchSchemas[resource], example: { status: 'PUBLISHED' } } } },
    },
    responses: {
      200: { description: `${names.singular} updated.`, content: successContent(entityResponseSchema(resource, true), { success: true, data: adminEntityExamples[resource] }) },
      400: contentErrorResponses[400],
      401: contentErrorResponses[401],
      403: contentErrorResponses[403],
      404: contentErrorResponses[404],
      409: contentErrorResponses[409],
      415: contentErrorResponses[415],
    },
  })
  {
    routes.openAPIRegistry.registerPath({
      method: 'delete', path: `/admin/${resource}/{id}`, tags: [names.adminTag], summary: `Safely hard delete ${names.article} ${names.singular}`,
      description: 'ADMIN or SUPER_ADMIN only. A PUBLISHED target does not by itself require elevated permission. The initial deletion succeeds when its fresh impact contains only the target and preserved or association-unlink effects. Explicit deletion of additional dependent records requires the documented SUPER_ADMIN confirmation flow. Protected, RESTRICT, Demo-fixture, historical-student, or unknown dependencies are blocked without deletion.',
      security: [{ accessCookie: [] }], request: { params: uuidParamSchema },
      responses: {
        200: { description: `${names.singular} safely deleted and audited.`, content: successContent(contentDeleteResponseSchema, { success: true, data: { id: exampleId, impact: { target: { resource: resource, id: exampleId, slug: 'example-record', status: 'DRAFT' }, outcome: 'SAFE', items: [] } } }) },
        401: contentErrorResponses[401], 403: contentErrorResponses[403], 404: contentErrorResponses[404],
        409: { description: 'Deletion requires confirmation or is blocked; the impact graph is returned in error.details.impact.', content: deletionConflictContent() },
      },
    })
    routes.openAPIRegistry.registerPath({
      method: 'post', path: `/admin/${resource}/{id}/hard-delete/confirm`, tags: [names.adminTag], summary: `Confirm hard deletion of ${names.article} ${names.singular}`,
      description: 'SUPER_ADMIN only. Submits the short-lived, actor-bound confirmation challenge returned only when deletion would explicitly remove additional dependent records. The complete impact graph is locked and revalidated before that work. Association unlinking alone is handled by the standard ADMIN-or-SUPER_ADMIN DELETE. A stale or changed graph returns 409 with an updated impact; protected dependencies remain blocked.',
      security: [{ accessCookie: [] }],
      request: { params: uuidParamSchema, body: { required: true, content: { 'application/json': { schema: hardDeleteConfirmationSchema, example: { challengeId: exampleId } } } } },
      responses: {
        200: { description: `${names.singular} and approved editorial effects were deleted atomically.`, content: successContent(contentDeleteResponseSchema, { success: true, data: { id: exampleId, impact: { target: { resource, id: exampleId, slug: 'example-record', status: 'PUBLISHED' }, outcome: 'REQUIRES_CONFIRMATION', items: [{ resourceType: 'SERVICE_DETAIL_ITEM', effect: 'DELETE', count: 2, relationshipPath: 'service.detailItems', sampleIds: [], code: 'SERVICE_DETAILS_EXPLICIT_DELETE', canConfirm: true, blocked: false }] } } }) },
        400: contentErrorResponses[400], 401: contentErrorResponses[401], 403: contentErrorResponses[403], 404: contentErrorResponses[404],
        409: { description: 'The challenge is stale, the graph changed, or deletion is blocked; the latest impact is returned.', content: deletionConflictContent() },
        415: contentErrorResponses[415],
      },
    })
  }
}

export const createContentRoutes = (
  contentRuntime: ContentRuntime,
  authRuntime: AuthRuntime,
) => {
  const routes = new OpenAPIHono<AuthEnv>()
  const publicRoutes = new OpenAPIHono<AuthEnv>()
  const adminRoutes = new OpenAPIHono<AuthEnv>()

  publicRoutes.use('*', publicReadCors(authRuntime))
  adminRoutes.use('*', authCors(authRuntime))
  adminRoutes.use('*', requireTrustedOrigin(authRuntime))
  adminRoutes.use('*', requireAuthentication(authRuntime))
  adminRoutes.use('*', requireRole('ADMIN', 'SUPER_ADMIN'))

  routes.openAPIRegistry.registerPath({
    method: 'post', path: '/admin/articles/{id}/seo-suggestions', tags: ['Admin — Articles'], summary: 'Generate Arabic SEO suggestions for an Article',
    description: 'ADMIN or SUPER_ADMIN only. Sends only the selected Article’s Arabic title, summary, and rich-text body to the configured Gemini model. Suggestions are validated but never saved, and no Article status, slug, publication timestamp, student data, or unrelated records are changed. A project-wide durable UTC-day limit is configured by GEMINI_DAILY_LIMIT (default 100; maximum 500).',
    security: [{ accessCookie: [] }], request: { params: uuidParamSchema },
    responses: {
      200: { description: 'Validated suggestions; the Article is unchanged.', content: { 'application/json': { schema: successEnvelopeSchema(articleSeoSuggestionSchema), example: { success: true, data: { seoTitleAr: 'دليل الدراسة الجامعية', seoDescriptionAr: 'تعرف على أهم المعلومات والخطوات للدراسة الجامعية.' } } } } },
      400: contentErrorResponses[400], 401: contentErrorResponses[401], 403: contentErrorResponses[403], 404: contentErrorResponses[404],
      429: { description: 'Either `GEMINI_DAILY_LIMIT_REACHED` with `{ remainingRequests: 0, resetAt }`, or `GEMINI_PROVIDER_QUOTA_EXCEEDED` with optional provider-supplied `{ retryAfterSeconds }`.', content: { 'application/json': { schema: errorResponseSchema, examples: { internalDailyLimit: { value: { success: false, error: { code: 'GEMINI_DAILY_LIMIT_REACHED', message: 'تم الوصول إلى الحد اليومي لاقتراحات تحسين محركات البحث. حاول مجدداً غداً.', details: { remainingRequests: 0, resetAt: '2026-11-28T00:00:00.000Z' } } } }, providerQuota: { value: { success: false, error: { code: 'GEMINI_PROVIDER_QUOTA_EXCEEDED', message: 'تم تجاوز حد مزود Gemini مؤقتاً. يرجى المحاولة لاحقاً.', details: { retryAfterSeconds: 60 } } } } } } } },
      502: { description: 'Gemini returned an unavailable or invalid response.', content: { 'application/json': { schema: errorResponseSchema } } },
      503: { description: 'Gemini is not configured or its configured model is unavailable.', content: { 'application/json': { schema: errorResponseSchema } } },
      504: { description: 'Gemini did not respond before the bounded request timeout.', content: { 'application/json': { schema: errorResponseSchema } } },
    },
  })
  adminRoutes.post('/articles/:id/seo-suggestions', async (c) => {
    const { id } = parse(uuidParamSchema, { id: c.req.param('id') })
    const service = contentRuntime.getSeoSuggestionService?.()
    if (!service) throw new ApiError(503, 'SEO_SUGGESTIONS_NOT_CONFIGURED', 'SEO suggestions are not configured.')
    return c.json(successResponse(await service.suggest(id)), 200)
  })

  routes.openAPIRegistry.registerPath({
    method: 'post', path: '/admin/articles/{id}/body-suggestions', tags: ['Admin — Articles'], summary: 'Generate an Arabic body optimization suggestion for an Article',
    description: 'ADMIN or SUPER_ADMIN only. Sends only the selected Article’s Arabic title, summary, and structured Arabic body to the configured Gemini model. The returned bodyAr uses the existing Article rich-text block schema and is never persisted. The provider must return a complete response and preserve every source HTTP(S) link or media URL; otherwise no suggestion is returned. This endpoint shares the project-wide durable GEMINI_DAILY_LIMIT with Article SEO suggestions.',
    security: [{ accessCookie: [] }], request: { params: uuidParamSchema },
    responses: {
      200: { description: 'Validated body suggestion; the Article is unchanged.', content: { 'application/json': { schema: successEnvelopeSchema(articleBodySuggestionSchema), example: { success: true, data: { bodyAr: [{ type: 'heading2', text: 'خطوات الاستعداد للدراسة' }, { type: 'paragraph', text: 'محتوى عربي منظم وواضح يحافظ على الروابط والوسائط.' }] } } } } },
      400: contentErrorResponses[400], 401: contentErrorResponses[401], 403: contentErrorResponses[403], 404: contentErrorResponses[404],
      413: { description: 'The stored body exceeds the safe bounded suggestion-input size.', content: { 'application/json': { schema: errorResponseSchema } } },
      429: { description: 'Either `GEMINI_DAILY_LIMIT_REACHED` with `{ remainingRequests: 0, resetAt }`, or `GEMINI_PROVIDER_QUOTA_EXCEEDED` with optional provider-supplied `{ retryAfterSeconds }`.', content: { 'application/json': { schema: errorResponseSchema } } },
      502: { description: 'Gemini returned invalid, incomplete, or link/media-lossy body content; no partial suggestion is returned.', content: { 'application/json': { schema: errorResponseSchema } } },
      503: { description: 'Gemini is not configured or its configured model is unavailable.', content: { 'application/json': { schema: errorResponseSchema } } },
      504: { description: 'Gemini did not respond before the bounded request timeout.', content: { 'application/json': { schema: errorResponseSchema } } },
    },
  })
  adminRoutes.post('/articles/:id/body-suggestions', async (c) => {
    const { id } = parse(uuidParamSchema, { id: c.req.param('id') })
    const service = contentRuntime.getSeoSuggestionService?.()
    if (!service) throw new ApiError(503, 'SEO_SUGGESTIONS_NOT_CONFIGURED', 'SEO suggestions are not configured.')
    return c.json(successResponse(await service.suggestBody(id)), 200)
  })

  routes.openAPIRegistry.registerPath({
    method: 'post', path: '/admin/articles/{id}/content-suggestions', tags: ['Admin — Articles'], summary: 'Generate unified Arabic Article content suggestions',
    description: 'ADMIN or SUPER_ADMIN only. Sends only the selected Article’s Arabic title, summary, and structured Arabic body in one Gemini request. The validated suggestion is never persisted and does not change status, slug, SEO metadata, or publication timestamps. The provider must preserve every source HTTP(S) link or media reference; invalid, incomplete, or truncated output is rejected. This endpoint shares the durable project-wide GEMINI_DAILY_LIMIT with the existing Article suggestion endpoints.',
    security: [{ accessCookie: [] }], request: { params: uuidParamSchema },
    responses: {
      200: { description: 'Validated unified content suggestion; the Article is unchanged.', content: { 'application/json': { schema: successEnvelopeSchema(articleContentSuggestionSchema), example: { success: true, data: { titleAr: 'دليل الدراسة الجامعية', summaryAr: 'ملخص عربي واضح للموضوع.', bodyAr: [{ type: 'heading2', text: 'خطوات الاستعداد للدراسة' }, { type: 'paragraph', text: 'محتوى عربي منظم يحافظ على الروابط والوسائط.' }] } } } } },
      400: contentErrorResponses[400], 401: contentErrorResponses[401], 403: contentErrorResponses[403], 404: contentErrorResponses[404],
      413: { description: 'The stored Article content exceeds the safe bounded suggestion-input size.', content: { 'application/json': { schema: errorResponseSchema } } },
      429: { description: 'Either `GEMINI_DAILY_LIMIT_REACHED` with `{ remainingRequests: 0, resetAt }`, or `GEMINI_PROVIDER_QUOTA_EXCEEDED` with optional provider-supplied `{ retryAfterSeconds }`.', content: { 'application/json': { schema: errorResponseSchema } } },
      502: { description: 'Gemini returned invalid, incomplete, or link/media-lossy content; no partial suggestion is returned.', content: { 'application/json': { schema: errorResponseSchema } } },
      503: { description: 'Gemini is not configured or its configured model is unavailable.', content: { 'application/json': { schema: errorResponseSchema } } },
      504: { description: 'Gemini did not respond before the bounded request timeout.', content: { 'application/json': { schema: errorResponseSchema } } },
    },
  })
  adminRoutes.post('/articles/:id/content-suggestions', async (c) => {
    const { id } = parse(uuidParamSchema, { id: c.req.param('id') })
    const service = contentRuntime.getSeoSuggestionService?.()
    if (!service) throw new ApiError(503, 'SEO_SUGGESTIONS_NOT_CONFIGURED', 'SEO suggestions are not configured.')
    return c.json(successResponse(await service.suggestContent(id)), 200)
  })

  routes.openAPIRegistry.registerPath({
    method: 'post', path: '/admin/articles/content-suggestions', tags: ['Admin — Articles'], summary: 'Generate unified Arabic Article content suggestions from unsaved form values',
    description: 'ADMIN or SUPER_ADMIN only. Validates the submitted current titleAr, summaryAr, and bodyAr without reading or writing an Article. Makes one Gemini request and returns a non-persisted unified suggestion. Submit the latest form values on every request, including accepted content suggestions before requesting SEO suggestions.',
    security: [{ accessCookie: [] }], request: { body: { required: true, content: { 'application/json': { schema: articleOptimizationInputSchema, example: { titleAr: 'دليل الدراسة الجامعية', summaryAr: 'ملخص عربي للموضوع.', bodyAr: [{ type: 'paragraph', text: 'محتوى عربي منظم.' }] } } } } },
    responses: {
      200: { description: 'Validated non-persisted content suggestion.', content: { 'application/json': { schema: successEnvelopeSchema(articleContentSuggestionSchema), example: { success: true, data: { titleAr: 'دليل الدراسة الجامعية', summaryAr: 'ملخص عربي واضح للموضوع.', bodyAr: [{ type: 'heading2', text: 'خطوات الاستعداد للدراسة' }, { type: 'paragraph', text: 'محتوى عربي منظم.' }] } } } } },
      400: contentErrorResponses[400], 401: contentErrorResponses[401], 403: contentErrorResponses[403], 413: { description: 'Submitted content exceeds the safe bounded suggestion-input size.', content: { 'application/json': { schema: errorResponseSchema } } },
      415: contentErrorResponses[415], 429: { description: 'Either `GEMINI_DAILY_LIMIT_REACHED` or `GEMINI_PROVIDER_QUOTA_EXCEEDED`.', content: { 'application/json': { schema: errorResponseSchema } } },
      502: { description: 'Gemini returned invalid, incomplete, or link/media-lossy content.', content: { 'application/json': { schema: errorResponseSchema } } }, 503: { description: 'Gemini is not configured or its configured model is unavailable.', content: { 'application/json': { schema: errorResponseSchema } } }, 504: { description: 'Gemini timed out.', content: { 'application/json': { schema: errorResponseSchema } } },
    },
  })
  adminRoutes.post('/articles/content-suggestions', async (c) => {
    const service = contentRuntime.getSeoSuggestionService?.()
    if (!service) throw new ApiError(503, 'SEO_SUGGESTIONS_NOT_CONFIGURED', 'SEO suggestions are not configured.')
    return c.json(successResponse(await service.suggestContentInput(parse(articleOptimizationInputSchema, await readJson(c.req.raw)))), 200)
  })

  routes.openAPIRegistry.registerPath({
    method: 'post', path: '/admin/articles/seo-suggestions', tags: ['Admin — Articles'], summary: 'Generate Arabic SEO suggestions from unsaved Article form values',
    description: 'ADMIN or SUPER_ADMIN only. Validates the submitted current titleAr, summaryAr, and bodyAr without reading or writing an Article. Makes one Gemini request and returns non-persisted SEO metadata. includeSlug=true, intended only for CREATE, additionally requests a valid descriptive English slug in that same provider call; an absent or invalid provider slug is omitted while valid SEO metadata is retained. This is independent of content optimization and shares its daily quota.',
    security: [{ accessCookie: [] }], request: { body: { required: true, content: { 'application/json': { schema: articleSeoSuggestionInputSchema, example: { titleAr: 'دليل الدراسة الجامعية', summaryAr: 'ملخص عربي للموضوع.', bodyAr: [{ type: 'paragraph', text: 'محتوى عربي منظم.' }], includeSlug: true } } } } },
    responses: {
      200: { description: 'Validated non-persisted SEO suggestions. slug is present only for includeSlug=true when the provider supplies a valid value.', content: { 'application/json': { schema: successEnvelopeSchema(articleSeoSuggestionResponseSchema), example: { success: true, data: { seoTitleAr: 'دليل الدراسة الجامعية', seoDescriptionAr: 'تعرف على أهم المعلومات والخطوات للدراسة الجامعية.', slug: 'university-study-guide' } } } } },
      400: contentErrorResponses[400], 401: contentErrorResponses[401], 403: contentErrorResponses[403], 413: { description: 'Submitted content exceeds the safe bounded suggestion-input size.', content: { 'application/json': { schema: errorResponseSchema } } },
      415: contentErrorResponses[415], 429: { description: 'Either `GEMINI_DAILY_LIMIT_REACHED` or `GEMINI_PROVIDER_QUOTA_EXCEEDED`.', content: { 'application/json': { schema: errorResponseSchema } } },
      502: { description: 'Gemini returned invalid metadata.', content: { 'application/json': { schema: errorResponseSchema } } }, 503: { description: 'Gemini is not configured or its configured model is unavailable.', content: { 'application/json': { schema: errorResponseSchema } } }, 504: { description: 'Gemini timed out.', content: { 'application/json': { schema: errorResponseSchema } } },
    },
  })
  adminRoutes.post('/articles/seo-suggestions', async (c) => {
    const service = contentRuntime.getSeoSuggestionService?.()
    if (!service) throw new ApiError(503, 'SEO_SUGGESTIONS_NOT_CONFIGURED', 'SEO suggestions are not configured.')
    const input = parse(articleSeoSuggestionInputSchema, await readJson(c.req.raw))
    return c.json(successResponse(await service.suggestSeoInput(input)), 200)
  })

  for (const resource of contentResources) {
    const names = metadata[resource]
    routes.openAPIRegistry.registerPath({
      method: 'patch', path: `/admin/${resource}/order`, tags: [names.adminTag], summary: `Atomically reorder ${resource}`,
      description: 'ADMIN or SUPER_ADMIN only. Submit the complete, unfiltered set of every non-archived record exactly once. The operation, audit record when records exist, and persisted optional manualOrder changes are atomic; manualOrder never controls default public list sorting. Empty orderedIds is valid only when no non-archived records exist.',
      security: [{ accessCookie: [] }], request: { body: { required: true, content: { 'application/json': { schema: contentReorderSchema, example: { orderedIds: ['b2b21ee5-f955-46ca-972f-6b6b81aa4a3d'] } } } } },
      responses: { 200: { description: 'Persisted optional manual order.', content: successContent(contentReorderResponseSchema, { success: true, data: { items: [{ id: 'b2b21ee5-f955-46ca-972f-6b6b81aa4a3d', manualOrder: 0 }] } }) }, 400: contentErrorResponses[400], 401: contentErrorResponses[401], 403: contentErrorResponses[403], 409: contentErrorResponses[409], 415: contentErrorResponses[415] },
    })
    adminRoutes.patch(`/${resource}/order`, async (c) => {
      const { orderedIds } = parse(contentReorderSchema, await readJson(c.req.raw))
      return c.json(successResponse(await contentRuntime.getService().reorder(resource, orderedIds, c.get('authClaims').userId)), 200)
    })
  }

  const scholarshipFilterOptionsSchema = z.object({
    studyLevels: z.array(z.object({ value: z.string(), labelAr: z.string().nullable(), count: z.number().int() })),
    fundingTypes: z.array(z.object({ value: z.string(), labelAr: z.string().nullable(), count: z.number().int() })),
  })
  routes.openAPIRegistry.registerPath({
    method: 'get', path: '/scholarships/filter-options', tags: ['Public — Scholarships'], summary: 'Get published Scholarship filter options',
    description: 'Distinct studyLevel and fundingType values across the complete PUBLISHED Scholarship dataset, independent of listing pagination. Unknown values are retained with labelAr=null rather than receiving a speculative label.',
    responses: { 200: { description: 'Published Scholarship facets.', content: { 'application/json': { schema: successEnvelopeSchema(scholarshipFilterOptionsSchema), example: { success: true, data: { studyLevels: [{ value: 'MASTERS', labelAr: 'ماجستير', count: 4 }], fundingTypes: [{ value: 'FULL', labelAr: 'تمويل كامل', count: 3 }] } } } } } },
  })
  publicRoutes.get('/scholarships/filter-options', async (c) => c.json(successResponse(await contentRuntime.getService().scholarshipFilterOptions()), 200))
  routes.openAPIRegistry.registerPath({ method: 'get', path: '/scholarship-options', tags: ['Public — Scholarships'], summary: 'List active Scholarship options', description: 'Lists active Study Level or Funding Type options in persisted editorial order. Scholarship payloads continue to use code strings.', request: { query: scholarshipOptionQuerySchema }, responses: { 200: { description: 'Active Scholarship options.', content: { 'application/json': { schema: scholarshipOptionListResponseSchema, example: { success: true, data: { items: [] } } } } }, 400: contentErrorResponses[400] } })
  routes.openAPIRegistry.registerPath({ method: 'get', path: '/admin/scholarship-options', tags: ['Admin — Scholarships'], summary: 'List Scholarship options', description: 'ADMIN or SUPER_ADMIN only. Includes inactive options unless activeOnly=true.', security: [{ accessCookie: [] }], request: { query: adminScholarshipOptionQuerySchema }, responses: { 200: { description: 'Scholarship options.', content: { 'application/json': { schema: scholarshipOptionListResponseSchema, example: { success: true, data: { items: [] } } } } }, 400: contentErrorResponses[400], 401: contentErrorResponses[401], 403: contentErrorResponses[403] } })
  routes.openAPIRegistry.registerPath({ method: 'post', path: '/admin/scholarship-options', tags: ['Admin — Scholarships'], summary: 'Create Scholarship option', description: 'ADMIN or SUPER_ADMIN only. Generates an immutable collision-safe code; the Admin submits type and Arabic name only.', security: [{ accessCookie: [] }], request: { body: { required: true, content: { 'application/json': { schema: scholarshipOptionCreateSchema, example: { type: 'STUDY_LEVEL', nameAr: 'سنة تحضيرية', sortOrder: 70 } } } } }, responses: { 201: { description: 'Scholarship option created.', content: { 'application/json': { schema: scholarshipOptionResponseSchema, example: { success: true, data: { id: exampleId, type: 'STUDY_LEVEL', code: 'CUSTOM_EXAMPLE', nameAr: 'سنة تحضيرية', isActive: true, sortOrder: 70, createdAt: '2026-11-14T00:00:00.000Z', updatedAt: '2026-11-14T00:00:00.000Z' } } } } }, 400: contentErrorResponses[400], 401: contentErrorResponses[401], 403: contentErrorResponses[403], 409: contentErrorResponses[409], 415: contentErrorResponses[415] } })
  routes.openAPIRegistry.registerPath({ method: 'patch', path: '/admin/scholarship-options/{id}', tags: ['Admin — Scholarships'], summary: 'Update Scholarship option', description: 'ADMIN or SUPER_ADMIN only. Code and type are immutable; Arabic label, activation, and sort order may change.', security: [{ accessCookie: [] }], request: { params: uuidParamSchema, body: { required: true, content: { 'application/json': { schema: scholarshipOptionUpdateSchema, example: { isActive: false } } } } }, responses: { 200: { description: 'Scholarship option updated.', content: { 'application/json': { schema: scholarshipOptionResponseSchema, example: { success: true, data: {} } } } }, 400: contentErrorResponses[400], 401: contentErrorResponses[401], 403: contentErrorResponses[403], 404: contentErrorResponses[404], 409: contentErrorResponses[409], 415: contentErrorResponses[415] } })
  publicRoutes.get('/scholarship-options', async (c) => { const { type } = parse(scholarshipOptionQuerySchema, queryObject(c.req.url)); return c.json(successResponse(await contentRuntime.getService().listScholarshipOptions(type, false)), 200) })
  adminRoutes.get('/scholarship-options', async (c) => { const query = parse(adminScholarshipOptionQuerySchema, queryObject(c.req.url)); return c.json(successResponse(await contentRuntime.getService().listScholarshipOptions(query.type, query.activeOnly !== true)), 200) })
  adminRoutes.post('/scholarship-options', async (c) => { const body = parse(scholarshipOptionCreateSchema, await readJson(c.req.raw)); return c.json(successResponse(await contentRuntime.getService().createScholarshipOption(body, c.get('authClaims').userId)), 201) })
  adminRoutes.patch('/scholarship-options/:id', async (c) => { const { id } = parse(uuidParamSchema, { id: c.req.param('id') }); const body = parse(scholarshipOptionUpdateSchema, await readJson(c.req.raw)); const input = Object.fromEntries(Object.entries(body).filter(([, value]) => value !== undefined)); return c.json(successResponse(await contentRuntime.getService().updateScholarshipOption(id, input, c.get('authClaims').userId)), 200) })

  for (const resource of contentResources) {
    registerDocumentation(routes, resource)

    publicRoutes.get(`/${resource}`, async (c) => {
      const query = parse(
        publicQuerySchemas[resource],
        queryObject(c.req.url),
      ) as ContentListQuery
      return c.json(
        successResponse(await contentRuntime.getService().list(resource, query, true)),
        200,
      )
    })

    publicRoutes.get(`/${resource}/:slug`, async (c) => {
      const { slug } = parse(slugParamSchema, { slug: c.req.param('slug') })
      return c.json(
        successResponse(await contentRuntime.getService().getPublic(resource, slug)),
        200,
      )
    })

    {
      adminRoutes.post(`/${resource}/:id/hard-delete/confirm`, async (c) => {
        const claims = c.get('authClaims')
        if (claims.role !== 'SUPER_ADMIN') throw new ApiError(403, 'FORBIDDEN', 'SUPER_ADMIN permission is required.')
        const { id } = parse(uuidParamSchema, { id: c.req.param('id') })
        const { challengeId } = parse(hardDeleteConfirmationSchema, await readJson(c.req.raw))
        return c.json(successResponse(await contentRuntime.getService().confirmHardDelete(resource, id, challengeId, claims.userId)), 200)
      })
    }

    adminRoutes.get(`/${resource}`, async (c) => {
      const query = parse(
        adminQuerySchemas[resource] as unknown as z.ZodType<ContentListQuery>,
        queryObject(c.req.url),
      ) as ContentListQuery
      return c.json(
        successResponse(await contentRuntime.getService().list(resource, query, false)),
        200,
      )
    })

    adminRoutes.get(`/${resource}/:id`, async (c) => {
      const { id } = parse(uuidParamSchema, { id: c.req.param('id') })
      return c.json(
        successResponse(await contentRuntime.getService().getAdmin(resource, id)),
        200,
      )
    })

    adminRoutes.post(`/${resource}`, async (c) => {
      const input = parse(
        contentCreateSchemas[resource] as z.ZodType<unknown>,
        await readJson(c.req.raw),
      ) as ContentWriteData
      return c.json(
        successResponse(await contentRuntime.getService().create(
          resource,
          input,
          c.get('authClaims').userId,
        )),
        201,
      )
    })

    adminRoutes.patch(`/${resource}/:id`, async (c) => {
      const { id } = parse(uuidParamSchema, { id: c.req.param('id') })
      const input = parse(
        contentPatchSchemas[resource] as z.ZodType<unknown>,
        await readJson(c.req.raw),
      ) as ContentWriteData
      return c.json(
        successResponse(await contentRuntime.getService().update(
          resource,
          id,
          input,
          c.get('authClaims').userId,
        )),
        200,
      )
    })
    {
      adminRoutes.delete(`/${resource}/:id`, async (c) => {
        const { id } = parse(uuidParamSchema, { id: c.req.param('id') })
        const claims = c.get('authClaims')
        return c.json(successResponse(await contentRuntime.getService().delete(resource, id, claims.userId, claims.role)), 200)
      })
    }
  }

  routes.route('/', publicRoutes)
  routes.route('/admin', adminRoutes)

  return routes
}
