# Frontend Integration Guide

## Admin table sorting (TA-99)

`sortBy` and `sortOrder` are Admin-only query parameters. `sortOrder` accepts `asc` or `desc` and defaults to `asc` when `sortBy` is supplied. Filtering is applied before ordering and pagination; every explicit order ends with `id ASC` for stable pages. Existing legacy `sort` parameters remain supported where already documented, but an explicit `sortBy` takes precedence.

| Endpoint | Allowed `sortBy` | Default when omitted | Null ordering | Example |
| --- | --- | --- | --- | --- |
| `/admin/countries` | `nameAr`, `status`, `featured`, `createdAt`, `updatedAt` | existing content-list default | n/a | `?sortBy=nameAr&sortOrder=asc` |
| `/admin/universities` | `nameAr`, `officialName`, `status`, `featured`, `createdAt`, `updatedAt` | existing content-list default | n/a | `?sortBy=officialName&sortOrder=desc` |
| `/admin/scholarships` | `titleAr`, `status`, `applicationStatus`, `verifiedDeadline`, `featured`, `createdAt`, `updatedAt` | existing content-list default | `verifiedDeadline`: null last | `?sortBy=verifiedDeadline&sortOrder=asc` |
| `/admin/services` | `titleAr`, `status`, `featured`, `createdAt`, `updatedAt` | existing content-list default | n/a | `?sortBy=updatedAt&sortOrder=desc` |
| `/admin/articles` | `titleAr`, `status`, `featured`, `createdAt`, `updatedAt` | existing content-list default | n/a | `?sortBy=createdAt&sortOrder=desc` |
| `/admin/faqs` | `questionAr`, `status`, `displayOrder`, `createdAt`, `updatedAt` | `displayOrder ASC, id ASC` | n/a | `?scope=GLOBAL&sortBy=questionAr&sortOrder=asc` |
| `/admin/academic-majors` | `nameAr`, `nameEn`, `slug`, `category`, `createdAt`, `updatedAt` | `nameAr ASC, id ASC` | `nameEn`, `category`: null last | `?search=طب&sortBy=nameEn&sortOrder=desc` |
| `/admin/cities` | `nameAr`, `nameEn`, `slug`, `countryId`, `createdAt`, `updatedAt` | `nameAr ASC, id ASC` | n/a | `?countryId=<uuid>&sortBy=nameAr&sortOrder=desc` |
| `/admin/users` | `name`, `email`, `role`, `isActive` | `name ASC, id ASC` | n/a | `?sortBy=email&sortOrder=asc` |
| `/admin/applications` | `fullName`, `email`, `applicationType`, `status`, `createdAt`, `updatedAt` | legacy `sort=newest` (`createdAt DESC, id ASC`) | n/a | `?sortBy=fullName&sortOrder=asc` |
| `/admin/inquiries` | `fullName`, `email`, `subject`, `status`, `createdAt`, `updatedAt` | legacy `sort=newest` (`createdAt DESC, id ASC`) | n/a | `?sortBy=subject&sortOrder=desc` |

About Us and Marketing are intentionally excluded: they are singleton/editorial resources rather than paginated Admin tables. Study-language and Scholarship-option catalog endpoints retain their explicit editorial `sortOrder`/code ordering and do not expose this table-sorting contract.

## Top-level content publication media requirement (TA-116)

For Countries, Universities, Scholarships, and Services, `imageUrl` and `imageAltAr` are individually optional in CREATE/PATCH so drafts remain valid. When entering `PUBLISHED`, at least one must exist in the final merged record. For Articles, the equivalent fields are `coverImageUrl` and `coverImageAltAr`. Image only, Arabic alternative text only, or both are valid; neither returns HTTP 400 `PUBLICATION_REQUIREMENTS_NOT_MET`, with both missing field paths in `error.details.fields`. Omitting a field during PATCH preserves its stored value.

### Clearing image and logo references (TA-120)

Use `null` only to clear a stored URL reference; omission preserves it and a valid URL replaces it. Top-level content accepts HTTP(S), while About Us and Marketing retain HTTPS-only URL validation. This never deletes the Cloudinary asset or clears any alternative text. Supported PATCH URL fields are: Country `imageUrl` and `overviewImageUrl`; University `imageUrl` and `logoUrl`; Scholarship and Service `imageUrl`; Article `coverImageUrl`; About Us `heroImageUrl` and `introImageUrl`; Marketing page images `heroImageUrl` and `ctaImageUrl`. Empty strings and invalid URLs return `400 VALIDATION_ERROR`. On a Country transition to `PUBLISHED`, clearing `imageUrl` is valid if the final merged `imageAltAr` remains present; both absent returns `400 PUBLICATION_REQUIREMENTS_NOT_MET`. This transition-only Country gate does not run for ordinary edits of an already published Country.

About Us URL removal is independent: `{ heroImageUrl: null }` or `{ introImageUrl: null }` clears only that URL and preserves stored alternative text. Omitted fields remain unchanged, and a later unrelated PATCH or URL replacement keeps that text. A newly supplied non-empty About Us alternative-text field still requires its corresponding image URL. Marketing image fields remain independently nullable.

## Quick Start — Connect Your Frontend

Production uses these shared-site HTTPS domains:

| Application | URL | API behavior |
| --- | --- | --- |
| Public Website | `https://tareeq-academy.com` | Reads published content and submits applications/inquiries without cookies |
| Admin Dashboard | `https://admin.tareeq-academy.com` | Uses Backend-owned HttpOnly cookies |
| Backend | `https://api.tareeq-academy.com` | API, OpenAPI, and Scalar |

Every application endpoint starts with `/api/v1`. A Next.js project can expose the API base URL as public configuration:

```dotenv
NEXT_PUBLIC_API_BASE_URL=https://api.tareeq-academy.com/api/v1
```

`NEXT_PUBLIC_API_BASE_URL` is an example name; confirm the Frontend repository's convention before adding it. Frontend applications must never receive `DATABASE_URL`, `DIRECT_DATABASE_URL`, `JWT_SECRET`, administrator passwords, or other Backend secrets.

Create separate Axios clients for public and authenticated calls:

```ts
import axios from 'axios'

const baseURL = process.env.NEXT_PUBLIC_API_BASE_URL
if (!baseURL) throw new Error('API base URL is required')

export const publicApi = axios.create({ baseURL })

export const adminApi = axios.create({
  baseURL,
  withCredentials: true,
  headers: { 'Content-Type': 'application/json' },
})
```

Verify the first public request:

```ts
const response = await publicApi.get('/countries', {
  params: { page: 1, limit: 1 },
})

console.log(response.status) // 200
console.log(response.data.success) // true
```

- API reference: [`https://api.tareeq-academy.com/docs`](https://api.tareeq-academy.com/docs)
- OpenAPI 3.1: [`https://api.tareeq-academy.com/openapi.json`](https://api.tareeq-academy.com/openapi.json)

## Public Website vs Admin Dashboard

- Public content `GET` and the approved application/inquiry `POST` requests require no authentication cookies. Browser requests are allowed from the configured `PUBLIC_ALLOWED_ORIGINS`; the approved Public Website origins are `https://tareeq-academy.com`, `https://www.tareeq-academy.com`, and `http://localhost:3000`. Server-to-server requests are not governed by browser CORS.
- Admin and Authentication requests use exact trusted origins. Set `withCredentials: true` so the browser stores and sends the API host's cookies.
- Login credentials come from authorized users. The Frontend learns the authoritative role from `GET /auth/me`.
- Access and refresh credentials remain in host-only HttpOnly cookies. Never copy them into `localStorage`, `sessionStorage`, JavaScript state, or Authorization headers.
- CSRF origin checks remain active for state-changing Authentication and Admin requests. Public CORS does not grant Admin permission.
- A successful password change clears local cookies and immediately invalidates every prior access and refresh credential for that account. Send the user to login; do not attempt a refresh or retry with the old cookies.
- Public content CORS remains read-only. Applications and inquiries have a separate, narrowly scoped non-credentialed `POST`/`OPTIONS` policy; future public mutations still require individual security review.

### Local authenticated development

`http://localhost` and `https://api.tareeq-academy.com` are different sites. A local Admin Dashboard calling the deployed API directly cannot rely on `SameSite=Lax` session cookies.

For real authenticated browser testing, use the shared-site production domains or run the Frontend and Backend on `localhost` with separate ports. Do not weaken cookies to `SameSite=None`, and do not add a BFF or proxy unless that architecture is separately approved. Server Actions do not automatically forward host-only cookies owned by another host.

## Roles and Implemented API

| Capability | Public user | `ADMIN` | `SUPER_ADMIN` |
| --- | ---: | ---: | ---: |
| Health and published-content reads | Yes | Yes | Yes |
| Start an Admin session | Authorized Admin credentials required | Yes | Yes |
| Use `/auth/me`, update own profile name, refresh, logout, or change password | No | Yes | Yes |
| List, create, update, publish, unpublish, archive, or reorder top-level content | No | Yes | Yes |
| Submit an application or inquiry | Yes | Yes | Yes |
| Review applications/inquiries and update workflow status or internal notes | No | Yes | Yes |
| Permanently delete an application or inquiry with explicit confirmation | No | No | Yes |
| Upload an image for an existing content workflow | No | Yes | Yes |
| Read or edit the singleton About Us page | Public: published only | No | Yes |
| Read administrator audit logs | No | No | Yes |
| List, create, and change administrator roles/activation | No | No | Yes |
| Read public site settings | Yes | Yes | Yes |
| Update public site settings | No | No | Yes |
| Send consent-approved anonymous analytics | Yes | Yes | Yes |
| Read analytics reports and journeys | No | No | Yes |
| Read published FAQs | Yes | Yes | Yes |
| Create, edit, publish, archive, and reorder FAQs | No | Yes | Yes |
| Read verified University programs, admission requirements, gallery, and dynamic filters | Yes | Yes | Yes |
| Manage University programs, admission requirements, gallery, Majors, Cities, and University type | No | Yes | Yes |
| Create administrator accounts | No | No | Yes |
| Delete administrator accounts | No | No endpoint | No endpoint |

`ADMIN` and `SUPER_ADMIN` have the same Content Management and FAQ-management permissions. Audit-log review, Admin-account management, About Us editing, site-settings updates, analytics reporting, and permanent submission deletion are SUPER_ADMIN-only. SUPER_ADMIN can create accounts, but physical Admin-account deletion is not implemented.

The local generated OpenAPI contains exactly 151 operations:

| Group | Operations | Access |
| --- | ---: | --- |
| System | 1 | Public health check |
| Authentication | 10 | Login, recovery, profile-name update, and cookie-session operations |
| Public Content | 11 | List and slug detail for five resources plus Scholarship filter options |
| Admin Content | 50 | Core content CRUD/reorder, guarded hard-delete preflight and SUPER_ADMIN confirmation, plus Country, Service, and Scholarship detail sections |
| Public Submissions | 2 | Create an application or general inquiry |
| Admin Submissions | 8 | List, UUID detail, workflow update, and SUPER_ADMIN-confirmed deletion |
| Admin Media | 1 | Authenticated Cloudinary image upload |
| Admin Audit Logs | 1 | SUPER_ADMIN-only read access |
| Admin Account Management | 3 | SUPER_ADMIN-only list, create, and update |
| Public Site Settings | 1 | Public read |
| Admin Site Settings | 1 | SUPER_ADMIN-only update |
| Public About Us | 1 | Published singleton read |
| Admin About Us | 2 | SUPER_ADMIN-only singleton read and update |
| Public Marketing Images | 1 | HOME/DESTINATIONS Hero and CTA image read |
| Admin Marketing Images | 2 | ADMIN/SUPER_ADMIN image read and update |
| Public Statistics | 1 | Published-content statistics |
| Public Student Journey | 1 | Active journey slots |
| Admin Student Journey | 3 | SUPER_ADMIN list, update, and reorder |
| Public Analytics | 1 | Anonymous event ingestion |
| Admin Analytics | 2 | SUPER_ADMIN-only reports |
| Public FAQs | 5 | Homepage plus four published-resource collections |
| Admin FAQs | 4 | Scoped list, create, update/archive, and atomic reorder |
| Public University Directory | 2 | Dynamic filter options and published programs |
| Admin University Programs | 3 | Scoped list, create, and update/archive |
| Public University Details | 2 | Scoped admission requirements and ordered gallery |
| Admin University Details | 8 | Admission list/create/update and gallery list/attach/update/reorder/detach |
| Admin Directory Catalogs | 4 | Major and City list/create operations |

Resources are `countries`, `universities`, `scholarships`, `services`, and `articles`.

```text
GET  /health

POST /auth/login                 GET  /auth/me
PATCH /auth/me                   # authenticated: { "name": "Admin Name" }
POST /auth/refresh               POST /auth/logout
POST /auth/change-password

GET  /{resource}                 GET   /{resource}/{slug}
GET  /admin/{resource}           GET   /admin/{resource}/{id}
POST /admin/{resource}           PATCH /admin/{resource}/{id}
PATCH /admin/{resource}/order
DELETE /admin/{resource}/{id}    # Countries, Universities, Scholarships, Services, and Articles
POST /admin/{resource}/{id}/hard-delete/confirm

POST /applications               POST  /inquiries
GET  /admin/applications         GET   /admin/inquiries
GET  /admin/applications/{id}    GET   /admin/inquiries/{id}
PATCH /admin/applications/{id}/status
PATCH /admin/inquiries/{id}/status
DELETE /admin/applications/{id}  # SUPER_ADMIN; JSON { "confirmation": "DELETE" }
DELETE /admin/inquiries/{id}     # SUPER_ADMIN; JSON { "confirmation": "DELETE" }

POST /admin/uploads/images
GET  /admin/audit-logs
GET  /admin/users                POST /admin/users                PATCH /admin/users/{id}
GET  /site-settings              GET  /admin/site-settings              PATCH /admin/site-settings
GET  /about
GET  /admin/about                PATCH /admin/about
GET  /marketing/pages/{pageKey}/images
GET  /admin/marketing/pages/{pageKey}/images
PATCH /admin/marketing/pages/{pageKey}/images
POST /analytics/events
GET  /admin/analytics/summary    GET /admin/analytics/journeys
GET  /faqs
GET  /countries/{slug}/faqs     GET /universities/{slug}/faqs
GET  /services/{slug}/faqs      GET /scholarships/{slug}/faqs
GET  /admin/faqs                POST /admin/faqs
PATCH /admin/faqs/{id}          DELETE /admin/faqs/{id}
PATCH /admin/faqs/order
GET  /universities/filter-options
GET  /universities/{slug}/programs/filter-options
GET  /universities/{slug}/programs
GET  /admin/universities/{universityId}/programs
POST /admin/universities/{universityId}/programs
PATCH /admin/university-programs/{id}
GET  /admin/academic-majors     POST /admin/academic-majors
PATCH /admin/academic-majors/{id} DELETE /admin/academic-majors/{id}
GET  /admin/cities              POST /admin/cities
PATCH /admin/cities/{id}        DELETE /admin/cities/{id}
GET  /admin/cities              POST /admin/cities
```

All paths above are relative to `https://api.tareeq-academy.com/api/v1`. Publication changes use the normal Admin `PATCH`; there is no separate publish endpoint and no DELETE operation.

Authentication endpoints are implemented even when an anonymous request correctly returns `401`. For example, `GET /auth/me` requires a valid access cookie.

Admin creation/deletion, image deletion, a standalone media library, public analytics reporting, and student accounts are not implemented. Audit records have no update or deletion endpoint.

## Practical Requests

### Published content

```ts
// Published countries
const countries = await publicApi.get('/countries', {
  params: { featured: true, page: 1, limit: 5 },
})

// Universities filtered by Country slug
const universities = await publicApi.get('/universities', {
  params: { country: 'romania', page: 1, limit: 12, sort: 'name' },
})

// Closed opportunities, including passed verified deadlines
const scholarships = await publicApi.get('/scholarships', {
  params: { applicationStatus: 'CLOSED', sort: 'deadline' },
})
```

Scholarship `status` controls editorial publication. `effectiveApplicationStatus` reports whether applications are effectively `OPEN` or `CLOSED`; a passed `verifiedDeadline` makes it `CLOSED` without hiding the published record.

### Featured content and public ordering

For Countries, Universities, Scholarships, Services, and Articles, an omitted `featured` parameter returns every eligible published record in `createdAt DESC, id ASC` order. `featured=false` returns only non-featured records in that same order. `featured=true` without an explicit `sort` returns only featured records in `featuredAt DESC NULLS LAST, createdAt DESC, id ASC` order. This lets `featured=true&limit=5` render the five most recently featured matching cards. `featuredAt` is server-managed: it is set only when an item becomes featured, preserved during ordinary edits, cleared when unfeatured, and set again when it is re-featured.

Legacy records that were already featured before this migration retain `featuredAt=null`; their historical activation time is unknown and is not fabricated. They remain visible in featured results after timestamped featured records, with deterministic `createdAt DESC, id ASC` fallback order.

To avoid duplicate cards without client-side post-pagination filtering, send the IDs rendered in the featured section as `excludeIds` in the normal collection request: `GET /scholarships?limit=12&excludeIds=<uuid>,<uuid>,...`. Exclusion is applied before sort, count, and pagination. It accepts one comma-separated, duplicate-free list of up to 50 UUIDs.

Explicit sorts remain supported: University `newest`/`name`, Scholarship `newest`/`deadline`, Article `newest`, and Country/Service `newest`. Country and Service also accept legacy explicit `sort=manual` for optional drag-and-drop placement; it is never the default. Scholarship `sort=deadline` continues to sort matching records by verified deadline; no feature-priority records are injected into filtered results.

Services and Articles currently contain only DRAFT seed records, so their public collections may correctly return an empty `items` array.

### About Us singleton

The Public Website reads `GET /about` after the reviewed About Us migration and Backend release are deployed. It returns `404 CONTENT_NOT_FOUND` until an Admin creates and publishes the singleton, and it never exposes DRAFT or ARCHIVED content. The response contains Hero, Introduction, optional Mission/Vision/CTA/SEO fields, `publishedAt`, and `updatedAt`; it deliberately omits Admin-only `status` and `createdAt`.

```ts
const about = await publicApi.get('/about')
```

Only SUPER_ADMIN uses the singleton Admin routes. `GET /admin/about` returns `404 CONTENT_NOT_FOUND` before the first save. `PATCH /admin/about` creates on first use and otherwise merges only supplied fields; do not send placeholders for fields that should remain unchanged. A PUBLISHED update requires Arabic `heroTitleAr`, `heroSubtitleAr`, `introTitleAr`, and `introBodyAr` in the fully merged record. Drafts may be incomplete.

```ts
await adminApi.patch('/admin/about', {
  heroTitleAr: 'عن أكاديمية طريق',
  heroSubtitleAr: 'نساعد الطلاب على اتخاذ قرارات دراسية مستنيرة.',
  introTitleAr: 'من نحن',
  introBodyAr: 'نص تعريفي متعدد الأسطر.\nيبقى محفوظاً كما هو.',
  status: 'PUBLISHED',
})
```

Upload optional Hero or Introduction images through `/admin/uploads/images` with `resource: 'about'`, then place the returned HTTPS `secureUrl` in `heroImageUrl` or `introImageUrl`. Do not attach an alternative-text field without its corresponding image URL. There is no About-specific image endpoint or arbitrary CTA URL field.

### Homepage and destinations marketing images

Use `GET /marketing/pages/HOME/images` or `GET /marketing/pages/DESTINATIONS/images` for optional `heroImageUrl`, `heroImageAltAr`, `ctaImageUrl`, and `ctaImageAltAr`. Every field is nullable; an all-null record means retain the existing static Frontend image fallback. ADMIN and SUPER_ADMIN manage the same fixed page keys through `GET`/`PATCH /admin/marketing/pages/{pageKey}/images`. Upload first through `/admin/uploads/images` with `resource: 'marketing'`, then save the returned HTTPS `secureUrl`. `null` explicitly clears a field and does not delete the Cloudinary asset.

### Login, current user, and refresh

```ts
await adminApi.post('/auth/login', { email, password })

const me = await adminApi.get('/auth/me')
console.log(me.data.data.user.role) // ADMIN or SUPER_ADMIN

await adminApi.patch('/auth/me', { name: 'Admin Name' })

await adminApi.post('/auth/refresh')
```

Login returns user data and sets cookies; it never returns JWTs. Refresh credentials are single-use, so coordinate concurrent `401` recovery into one refresh attempt. Logout clears the current browser session:

```ts
await adminApi.post('/auth/logout')
```

### Read and publish Admin content

```ts
const drafts = await adminApi.get('/admin/articles', {
  params: { status: 'DRAFT', page: 1, limit: 12, sort: 'newest' },
})

// Use authorized non-production test data only.
const created = await adminApi.post('/admin/countries', {
  nameAr: 'وجهة تجريبية',
  slug: 'example-destination',
  introductionAr: 'مقدمة تعريفية للاختبار.',
  detailsAr: 'معلومات دراسية تجريبية غير منشورة.',
  status: 'DRAFT',
})

const id = created.data.data.id
await adminApi.patch(`/admin/countries/${id}`, { featured: true })
await adminApi.patch(`/admin/countries/${id}`, {
  imageUrl: 'https://cdn.example.invalid/countries/example-destination.webp',
  imageAltAr: 'صورة توضيحية للوجهة التجريبية',
  status: 'PUBLISHED',
})
```

A Country entering `PUBLISHED` must have at least one of `imageUrl` or `imageAltAr` in the final merged record. Both remain optional in `DRAFT`; neither field is individually required for publication. Supplied values must still pass their respective schema validation.

Admin detail and update routes use UUIDs, while public detail routes use slugs. The first publication sets `publishedAt`; later unpublish/archive transitions preserve it. Published slugs are immutable.

### Final Article SEO suggestions

```ts
const { data } = await adminApi.post('/admin/articles/seo-suggestions', {
  titleAr: form.titleAr,
  summaryAr: form.summaryAr,
  bodyAr: form.bodyAr,
  includeSlug: true, // CREATE only
})
// data.data is { seoTitleAr, seoDescriptionAr, slug? }. Use slug only when it
// is present and valid; otherwise use the existing programmatic slug generator.
// Include SEO and the selected slug explicitly in the following POST.
```

Both ADMIN roles may request suggestions. The unsaved endpoint sends only the final Arabic title, summary, and body to Gemini; it does not persist or read an Article. Set `includeSlug: true` only for CREATE to request one optional descriptive English slug in the same provider call. Missing or invalid suggested slugs are omitted without discarding valid SEO, so use the existing programmatic slug generator; suggested slugs are still subject to authoritative CREATE uniqueness checks. For EDIT, omit includeSlug: title, summary, and body changes regenerate SEO only and never change the slug. `GEMINI_DAILY_LIMIT` defaults to 100 durable project-wide requests per UTC day (maximum 500). For `429 GEMINI_DAILY_LIMIT_REACHED`, display `error.message` and retry at `error.details.resetAt`. For `429 GEMINI_PROVIDER_QUOTA_EXCEEDED`, display `error.message` and honor `error.details.retryAfterSeconds` only when supplied. Handle `503` when the service or configured model is unavailable. Do not invoke it for image-only, relationship-only, or status-only saves.

### Legacy persisted Article suggestion endpoints

```ts
const { data } = await adminApi.post(`/admin/articles/${articleId}/body-suggestions`)
const suggestion = data.data // { bodyAr: ArticleRichTextBlock[] }
// Render suggestion.bodyAr as a preview. Do not replace the editor value automatically.
// Only after explicit editor approval:
await adminApi.patch(`/admin/articles/${articleId}`, { bodyAr: suggestion.bodyAr })
```

These persisted-ID endpoints remain available for backward compatibility. The final Admin workflow exposes one optional optimization action and must use the unsaved unified `/admin/articles/content-suggestions` endpoint below instead. The same validation, quota, and safe-error rules apply.

### Request unified Article content suggestions

```ts
const { data } = await adminApi.post(`/admin/articles/${articleId}/content-suggestions`)
const suggestion = data.data // { titleAr, summaryAr, bodyAr }
// Preview all three values. Apply only the editor-approved values to local form state.
await adminApi.patch(`/admin/articles/${articleId}`, {
  titleAr: suggestion.titleAr,
  summaryAr: suggestion.summaryAr,
  bodyAr: suggestion.bodyAr,
})
```

The endpoint makes one Gemini request and one shared daily-quota consumption for all three fields. It never persists a suggestion or alters status, slug, SEO metadata, or publication timestamps. `titleAr` is a required trimmed string up to 300 characters; `summaryAr` is a required trimmed string up to 20,000 characters; `bodyAr` is the same non-empty array of supported rich-text blocks used by Article PATCH. On `413 CONTENT_SUGGESTION_SOURCE_TOO_LARGE`, `502 SEO_SUGGESTION_INVALID_RESPONSE`, `503`, `504`, or either documented `429`, keep all current form values and offer retry/manual editing.

### Optimize unsaved Article form values

```ts
const currentContent = {
  titleAr: form.titleAr,
  summaryAr: form.summaryAr,
  bodyAr: form.bodyAr,
}

const contentSuggestion = await adminApi.post('/admin/articles/content-suggestions', currentContent)
// Preview and selectively apply contentSuggestion.data.data to local form state only.

const seoSuggestion = await adminApi.post('/admin/articles/seo-suggestions', {
  titleAr: form.titleAr,
  summaryAr: form.summaryAr,
  bodyAr: form.bodyAr,
  includeSlug: isCreating ? true : undefined,
})
// Save once later through the normal POST /admin/articles or PATCH /admin/articles/{id}.
```

Both unsaved endpoints require only the current `titleAr`, `summaryAr`, and `bodyAr`; they do not require an Article ID or read/write any Article. Do not send slug, status, images, relationships, SEO fields, model settings, or extra fields. All three fields are required: title is 1–300 trimmed characters, summary is 1–20,000 trimmed characters, and body has 1–500 supported non-empty rich-text blocks. They are independent: SEO can run first, or immediately after locally accepting content changes. Each successful request consumes one shared UTC-day Gemini quota unit. On validation, size, provider, or quota errors, preserve current form values and let the editor retry or edit manually.

If the editor explicitly selects the no-AI fallback after an SEO request fails, send only `seoMode: "deterministic"` with the normal Article CREATE/PATCH (do not send either SEO field). The Backend derives seoTitleAr from the final titleAr and seoDescriptionAr from the final summaryAr, strips markup, normalizes whitespace, and enforces the 120/320-character limits without Gemini or quota consumption. This fallback is never implicit. Do not combine seoMode with seoTitleAr or seoDescriptionAr.

### Final Article save lifecycle

For normal Article CREATE and PATCH, the Backend never calls Gemini. CREATE flow: optionally accept content optimization, validate the final form, call SEO suggestions with `includeSlug: true`, use its valid optional slug or the existing programmatic slug generator, then send one CREATE with the selected slug and returned SEO fields. A `409 SLUG_CONFLICT` means the selected slug already exists; generate a new local slug and resubmit the same SEO fields without another suggestion request. After a Gemini failure, wait for explicit Retry, cancellation, or deterministic SEO fallback; fallback CREATE uses the programmatic slug and `seoMode: "deterministic"`. PATCH flow: compare titleAr, summaryAr, and bodyAr with the persisted snapshot; if any changed, request SEO without includeSlug and include both new values, otherwise omit SEO fields and seoMode. This includes body-only changes. Never regenerate the slug on EDIT. Deterministic mode replaces both prior custom, deterministic, or AI metadata using the final merged title and summary.

Send a slug on CREATE as today. Before first publication, PATCH may change it. After an Article has a persisted `publishedAt`, a different slug always returns `409 PUBLISHED_SLUG_IMMUTABLE`, even if the Article is later DRAFT or ARCHIVED and even in a combined status/slug PATCH. Sending the unchanged slug is accepted. Do not rely on a title or SEO change to alter a slug.

If another editor saved the same Article after the Dashboard loaded it, a stale PATCH can return `409 CONTENT_UPDATE_CONFLICT`. Refresh the Article, merge/reapply the editor’s intended changes, and submit a new PATCH; do not retry the stale payload unchanged.

### Optional top-level manual ordering

`ADMIN` and `SUPER_ADMIN` can retain a future drag-and-drop sequence through `PATCH /admin/{resource}/order`. Send `{ "orderedIds": ["uuid", "..."] }` containing the complete, unfiltered set of all non-archived records exactly once. The response is `{ success: true, data: { items: [{ id, manualOrder }] } }` in the persisted order. This optional manual order never changes public default list sorting. Fetch every page of the unfiltered Admin collection (maximum 50 per page), discard archived records locally, then submit the remaining complete set. `409 ORDER_SET_MISMATCH` means a record was added, archived, or otherwise changed while the editor was preparing the full set; refresh every page and retry. An empty array is valid only when no non-archived records exist. Never send only the current page or a filtered subset.

Administrative list requests use the same activation chronology when `featured=true` and no explicit `sort` is supplied: `featuredAt DESC NULLS LAST, createdAt DESC, id ASC`. Other omitted-sort Admin lists remain `createdAt DESC, id ASC`; status filtering remains independent of this ordering.

### Guarded hard deletion — Phases A and B

`DELETE /admin/{resource}/{id}` is available for Countries, Universities, Scholarships, Services, and Articles. Both `ADMIN` and `SUPER_ADMIN` must use the existing authenticated, trusted-origin request flow. Publication status alone does not change permission: a DRAFT, PUBLISHED, or ARCHIVED target is deleted immediately when its fresh graph contains only the target, preserved history, and association unlinking. A successful response is `{ success: true, data: { id, impact } }`, where `impact.outcome` is `SAFE`, and is atomically audited. For Articles, `ArticleScholarship` association rows are explicitly removed while linked Countries, Universities, and Scholarships remain preserved; audit and analytics history also remain preserved.

`409 DELETE_REQUIRES_CONFIRMATION` is a non-mutating preflight result only when the impact would explicitly delete additional dependent records (for example, owned detail records). For a `SUPER_ADMIN`, its `error.details.confirmation` contains a short-lived, actor-bound `{ challengeId, expiresAt }`. Submit that exact challenge in `POST /admin/{resource}/{id}/hard-delete/confirm`; the Backend locks and fully revalidates the graph before performing that approved work. A changed, expired, reused, or cross-actor challenge returns `409 DELETE_REQUIRES_CONFIRMATION` with the latest impact and, when still eligible, a replacement challenge. `ADMIN` cannot confirm this elevated operation. Never send a `force` flag.

`409 DELETE_BLOCKED` is final for the request and is returned for protected student history, scope-bound FAQs, required foreign keys, protected demo fixtures, or incomplete/unknown analysis. Audit and analytics history is reported as `PRESERVE` and is never deleted. The API never deletes Cloudinary or other external assets.

Each impact item includes `resourceType`, `effect` (`DELETE`, `SET_NULL`, `UNLINK`, `PRESERVE`, `BLOCK`, or `UNKNOWN`), `count`, `relationshipPath`, up to five safe `sampleIds`, a stable `code`, `canConfirm`, and `blocked`. Render this as a review dialog before confirming; do not derive deletion effects in the browser. The full matrix is in [`hard-delete-phase-a.md`](./hard-delete-phase-a.md).

Use Scalar for each resource's required fields and relationship rules. In particular, Universities require a Country and Scholarship relationships must be consistent. A Scholarship `officialSourceUrl` is optional for DRAFT and PUBLISHED records; omit it on PATCH to preserve it, send `null` to clear it, and send only a valid HTTP(S) URL when providing a value.

## Upload a Content Image

Upload the image before creating or updating the content record. Use the authenticated `adminApi`, but let the browser set the multipart boundary—do not set `Content-Type` manually for `FormData`.

```ts
const form = new FormData()
form.set('resource', 'countries')
form.set('file', selectedFile)

const uploaded = await adminApi.post('/admin/uploads/images', form)
const imageUrl = uploaded.data.data.secureUrl

await adminApi.patch(`/admin/countries/${countryId}`, {
  imageUrl,
  imageAltAr: 'وصف عربي للصورة',
})
```

Allowed `resource` values are `countries`, `universities`, `scholarships`, `services`, `articles`, and `about`. The file must be a non-animated JPEG, PNG, or WebP image of at most 4,000,000 bytes. The complete multipart body must remain at or below 4,100,000 bytes, so the Frontend should send only the required `resource` and `file` fields. The Backend verifies the actual bytes and rejects MIME mismatches, malformed files, SVG, GIF, and other formats.

HTTP `201` returns:

```json
{
  "success": true,
  "data": {
    "assetId": "provider-asset-id",
    "publicId": "tareeq-academy/countries/server-generated-id",
    "secureUrl": "https://res.cloudinary.com/example/image/upload/v1/tareeq-academy/countries/server-generated-id.webp",
    "format": "webp",
    "bytes": 183204,
    "width": 1600,
    "height": 900
  }
}
```

Use only `secureUrl` in the existing content image field. The Frontend must not receive Cloudinary credentials, construct signed uploads, or assume this endpoint changes a content record. There is no deletion or media-library workflow in Task #7.

## Student Applications and Inquiries

Public forms use `publicApi` without `withCredentials`. Always send `privacyAccepted: true`, include an empty hidden `website` field as the honeypot, and do not retain or display an application identifier—the API intentionally returns only a minimal confirmation.

University admission example:

```ts
await publicApi.post('/applications', {
  applicationType: 'UNIVERSITY_ADMISSION',
  countryId: selectedCountryId || null,
  universityId: selectedUniversityId || null,
  studyLevel: selectedStudyLevel || null,
  intendedMajor: intendedMajor || null,
  fullName,
  email,
  phone: phone || null,
  message,
  privacyAccepted: true,
  website: '',
})
```

Scholarship assistance works with or without a specific scholarship:

```ts
await publicApi.post('/applications', {
  applicationType: 'SCHOLARSHIP_ASSISTANCE',
  scholarshipId: selectedScholarshipId || null,
  countryId: selectedCountryId || null,
  universityId: selectedUniversityId || null,
  studyLevel: selectedStudyLevel || null,
  intendedMajor: intendedMajor || null,
  fullName,
  email,
  phone: phone || null,
  message,
  privacyAccepted: true,
  website: '',
})
```

When supplied, Country and University IDs must refer to published records and be mutually consistent. A Scholarship ID must identify a published, currently open opportunity and must be consistent with any supplied Country or University. Study levels currently use the same bounded text values exposed by Scholarship content; there is no separate study-level enumeration.

General inquiry example:

```ts
await publicApi.post('/inquiries', {
  fullName,
  email,
  phone: phone || null,
  subject,
  message,
  privacyAccepted: true,
  website: '',
})
```

Both endpoints return HTTP `201`:

```json
{
  "success": true,
  "data": { "message": "Submission received." }
}
```

HTTP `201` confirms that the Backend committed the submission to PostgreSQL. It does not guarantee that the Arabic confirmation email or Admin notification has already been delivered. Email delivery runs independently through a durable retryable outbox, so the Frontend must use the API response—not email arrival—as the submission result.

Bind `error.details.fields` to the matching form fields. HTTP `429` with `SUBMISSION_RATE_LIMITED` means the shared 15-minute limit was reached. Do not retry automatically. The Backend stores the consent timestamp; it never exposes submissions through public lookup endpoints.

Admin review uses `adminApi` with cookies:

```ts
const applications = await adminApi.get('/admin/applications', {
  params: { status: 'NEW', applicationType: 'SCHOLARSHIP_ASSISTANCE', sort: 'newest' },
})

await adminApi.patch(`/admin/applications/${id}/status`, {
  status: 'IN_REVIEW',
  internalNote: 'تمت مراجعة الطلب.',
})
```

Only a `SUPER_ADMIN` may permanently delete a submission. After the Dashboard's explicit destructive-action dialog is confirmed, send the exact JSON body below through the existing authenticated `adminApi` client (cookies and trusted `Origin` remain required), then refresh the affected list:

```ts
await adminApi.delete(`/admin/applications/${id}`, {
  data: { confirmation: 'DELETE' },
})

await adminApi.delete(`/admin/inquiries/${id}`, {
  data: { confirmation: 'DELETE' },
})
```

Both operations return `{ success: true, data: { id } }`. `400` means the UUID or literal confirmation is invalid, `403` means the active role is not `SUPER_ADMIN`, and `404` means the record no longer exists. The server atomically deletes only the selected submission and its direct `EmailNotification` outbox records; it never deletes the related Scholarship/Country/University, unrelated submissions, or audit history. Do not offer an optimistic UI removal before the `200` response.

The same list/detail/status pattern exists under `/admin/inquiries`. Allowed workflow statuses are `NEW`, `IN_REVIEW`, `RESOLVED`, and `CLOSED`. Internal notes are private Admin fields.

### Admin notification detail links

Admin submission emails can link directly to the Dashboard only when the Backend deployment supplies the exact UI-route templates `ADMIN_APPLICATION_DETAILS_URL_TEMPLATE` and `ADMIN_INQUIRY_DETAILS_URL_TEMPLATE`. Each must be an HTTP(S) URL containing the literal `{id}` placeholder, which the Backend replaces with the submission UUID. The Dashboard team must provide its actual application and inquiry detail routes; the Backend does not infer or invent them. The application email label is `عرض طلب التقديم`; the inquiry label is `عرض الاستفسار`. Both links open in a new tab, and the plain-text alternative includes the same URL.

## Reusable FAQ Integration

Homepage FAQs use the explicit `GLOBAL` scope. Resource pages use their existing slug automatically; do not ask an Admin to type a slug or URL:

```ts
const homepageFaqs = await publicApi.get('/faqs', {
  params: { scope: 'GLOBAL', page: 1, limit: 5 },
})

const countryFaqs = await publicApi.get(`/countries/${countrySlug}/faqs`, {
  params: { page: 1, limit: 5 },
})
```

The same nested contract exists for `/universities/{slug}/faqs`, `/services/{slug}/faqs`, and `/scholarships/{slug}/faqs`. Public responses contain published entries only and sort by `displayOrder`, then `id`. Render the first five from page 1 and request later pages for “show more”; there is no fixed total FAQ limit. A `404 FAQ_PARENT_NOT_FOUND` means the parent is absent or not published.

Admin screens scope every request with the current resource UUID. Homepage management sends `scope: 'GLOBAL'` and omits `parentId`; resource screens send the matching scope and UUID:

```ts
const scopeByResource = {
  country: 'COUNTRY',
  university: 'UNIVERSITY',
  service: 'SERVICE',
  scholarship: 'SCHOLARSHIP',
} as const

const params = resourceType === 'homepage'
  ? { scope: 'GLOBAL' as const }
  : { scope: scopeByResource[resourceType], parentId: resourceId }

const faqs = await adminApi.get('/admin/faqs', {
  params: { ...params, page: 1, limit: 50 },
})

await adminApi.post('/admin/faqs', {
  ...params,
  questionAr,
  answerAr,
  questionEn: questionEn || null,
  answerEn: answerEn || null,
  status: 'DRAFT',
})

await adminApi.patch(`/admin/faqs/${faqId}`, {
  questionAr,
  answerAr,
  status: 'PUBLISHED',
})

await adminApi.patch(`/admin/faqs/${faqId}`, { status: 'ARCHIVED' })
```

Arabic question and answer are required. English question and answer are optional but must be supplied or cleared together. Scope and parent are immutable after creation; create a new entry if the content belongs elsewhere. There is no DELETE operation, and draft or archived entries must never be rendered as published.

Reordering is a strict, atomic full-set operation. Submit every non-archived FAQ ID for the current parent exactly once in the desired order:

```ts
await adminApi.patch('/admin/faqs/order', {
  ...params,
  orderedIds: activeFaqs.map((faq) => faq.id),
})
```

On `409 FAQ_ORDER_SET_MISMATCH`, refetch the scoped Admin list and retry from the new active set. Never combine IDs from another resource or include archived IDs. This contract prevents unrelated FAQs from appearing or being reordered together.

## University Programs and Advanced Filters

The existing University collection accepts additive P1/P2 filters while preserving every existing parameter:

```ts
const filters = {
  country: 'romania',
  major: 'medicine',
  studyLevel: 'BACHELORS',
  language: 'ENGLISH',
  city: 'bucharest',
  universityType: 'PUBLIC',
  page: 1,
  limit: 12,
}

const [universities, options] = await Promise.all([
  publicApi.get('/universities', { params: filters }),
  publicApi.get('/universities/filter-options', { params: filters }),
])
```

`major`, `studyLevel`, and `language` must match the same published program. A University is never returned by combining a Major from one program with a level or language from another. City and type apply at University level. Without P1 filters, published Universities that have no normalized program records continue to appear. Render an ordinary empty state when `data.pagination.total` is zero.

Use the same filter state for related Scholarships, but map University fields to their namespaced Scholarship parameters. The two collections paginate independently; never pass the IDs from the current University page:

```ts
const universityFilters = {
  country: 'romania',
  major: 'medicine',
  studyLevel: 'BACHELORS',
  language: 'ENGLISH',
  city: 'bucharest',
  universityType: 'PUBLIC',
}

const [universities, scholarships] = await Promise.all([
  publicApi.get('/universities', {
    params: { ...universityFilters, page: universityPage, limit: 12, sort: 'newest' },
  }),
  publicApi.get('/scholarships', {
    params: {
      universityCountry: universityFilters.country,
      universityMajor: universityFilters.major,
      universityStudyLevel: universityFilters.studyLevel,
      universityLanguage: universityFilters.language,
      universityCity: universityFilters.city,
      universityType: universityFilters.universityType,
      applicationStatus: 'OPEN',
      page: scholarshipPage,
      limit: 6,
      sort: 'deadline',
    },
  }),
])
```

The Scholarship response total counts distinct Scholarships associated with every matching University, not only the 12 Universities on `universityPage`. Any University Directory parameter requires an associated published University. `universityMajor`, `universityStudyLevel`, and `universityLanguage` match the same published Program, so several matching Programs never duplicate one Scholarship.

Keep similarly named fields distinct: `country`, `studyLevel`, `search`, and `featured` filter Scholarship fields; `universityCountry`, `universityStudyLevel`, `universitySearch`, and `universityFeatured` filter the associated University or its Programs. The legacy `university` parameter still selects one exact University slug. All supplied conditions use AND semantics. `applicationStatus` filters the effective state, so a published Scholarship with stored `OPEN` and a passed deadline is returned by `applicationStatus=CLOSED`.

Filter-option counts are distinct matching-University counts, not program counts. Each facet ignores its own selected value while applying every other active filter. This lets the UI show alternative values without inflating counts when a University has several programs. Unsupported values are absent. Controlled study levels are `FOUNDATION`, `DIPLOMA`, `BACHELORS`, `MASTERS`, and `PHD`; teaching-language values come from the documented enum.

Load verified public offerings independently from the University detail:

```ts
const options = await publicApi.get(`/universities/${universitySlug}/programs/filter-options`, {
  params: { faculty: selectedFaculty, search, page: 1, limit: 12 },
})

const programs = await publicApi.get(`/universities/${universitySlug}/programs`, {
  params: { search, academicMajorId: selectedMajorId, studyLevel, language, faculty: selectedFaculty, page: 1, limit: 12 },
})
```

Only published programs under a published University are returned. Each item includes its exact Arabic/optional English program title, normalized Major, optional localized faculty, study level, teaching languages, optional paired duration fields, HTTPS official source, optional `verifiedAt`, and first publication time. `tuition` is the newest academic-year schedule or `null`; `tuitionFees` contains all explicit schedules in descending academic-year order. Amounts are decimal strings and may be exactly `"0"`; never substitute zero when `tuition` is null.

`GET /universities/{slug}/programs/filter-options` is public and returns independent paginated lists under `data.faculties` and `data.majors`. It only includes PUBLISHED programs for the requested PUBLISHED University. Faculty items have `{ value, nameAr, nameEn }`; use the exact returned `value` as `faculty` to refresh dependent majors. Academic-major items use their stable UUID `id`, which is sent as `academicMajorId` to the program list. `search` matches Arabic/English faculty and major names. A program without faculty names remains eligible for its major but never emits an empty faculty option. An empty collection is a successful `200` response with `{ items: [], pagination: { total: 0, totalPages: 0 } }`; a missing or unpublished University returns `404 CONTENT_NOT_FOUND`.

For Admin data entry, load or create controlled catalogs, then create a program using UUIDs already held by the edit page:

```ts
const majors = await adminApi.get('/admin/academic-majors', { params: { search, page: 1, limit: 50 } })
const cities = await adminApi.get('/admin/cities', { params: { countryId, page: 1, limit: 50 } })

await adminApi.patch(`/admin/universities/${universityId}`, {
  cityId: selectedCityId || null,
  universityType: selectedType || null,
})

const created = await adminApi.post(`/admin/universities/${universityId}/programs`, {
  academicMajorId,
  nameAr: 'بكالوريوس الطب والجراحة',
  nameEn: 'Bachelor of Medicine and Surgery',
  facultyNameAr: 'كلية الطب',
  facultyNameEn: 'Faculty of Medicine',
  durationValue: 6,
  durationUnit: 'YEARS',
  studyLevel: 'BACHELORS',
  languages: ['ENGLISH'],
  tuition: {
    amount: '12000.00',
    currency: 'EUR',
    billingPeriod: 'YEAR',
    academicYear: '2026/2027',
  },
  status: 'DRAFT',
  officialSourceUrl,
  // Optional provenance metadata; omit verifiedAt when no verification time is recorded.
})

await adminApi.patch(`/admin/university-programs/${created.data.data.id}`, {
  languages: ['ENGLISH', 'ROMANIAN'],
  status: 'PUBLISHED',
})
```

Official sources must use HTTPS. `verifiedAt` is optional; when supplied it cannot be in the future. At least one teaching language is required for publication. Duration value/unit must be supplied or cleared together. Supplying a tuition schedule in a later PATCH upserts only that `academicYear`; older schedules remain available. Currency is an uppercase ISO code, billing period is `YEAR`, `SEMESTER`, or `FULL_PROGRAM`, and the academic year is consecutive `YYYY/YYYY`. Archive with `status: 'ARCHIVED'`; there is no program DELETE operation. Existing `cityAr` and `cityEn` remain the backward-compatible display fallback when `cityId` is null. Do not infer a normalized City, University type, Major, level, language, tuition, or currency from historical prose.

## University Details Page Tabs

The Overview tab continues to use `GET /universities/{slug}` and the Programs tab uses the program collection above. Load the remaining tabs independently:

```ts
const [admission, gallery, faqs, scholarships] = await Promise.all([
  publicApi.get(`/universities/${universitySlug}/admission-requirements`),
  publicApi.get(`/universities/${universitySlug}/gallery`),
  publicApi.get(`/universities/${universitySlug}/faqs`, { params: { page: 1, limit: 5 } }),
  publicApi.get('/scholarships', { params: { university: universitySlug, page: 1, limit: 3 } }),
])
```

Admission requirements return three arrays: `university`, `studyLevels`, and `programs`. Render them under their explicit scope; do not copy University-level text into every program. Empty arrays are valid. Program-scoped rows include their program UUID and summary. Public results are published-only and retain official source/verification fields.

Gallery results are `data.items`, ordered by `displayOrder` and stable ID. An empty gallery is valid and does not affect the existing University `imageUrl` cover. FAQ behavior is unchanged: University association is strict, only published entries are public, the default limit is five, and later pages load the remainder.

Related scholarships require no new endpoint. `GET /scholarships?university={universitySlug}&page=1&limit=3` returns published associated records, a total, card fields, and the existing authoritative `effectiveApplicationStatus`. Increment `page` for “load more.” A published scholarship remains visible when its effective state is `CLOSED`; never relabel it OPEN.

Admin admission management uses:

```ts
await adminApi.post(`/admin/universities/${universityId}/admission-requirements`, {
  // Omit scope for a general UNIVERSITY requirement.
  contentAr: 'أحضر المستندات المطلوبة.\nتُحفظ الفواصل والأسطر المتعددة.',
  status: 'PUBLISHED',
})

await adminApi.patch(`/admin/university-admission-requirements/${requirementId}`, {
  contentAr: 'نص محدث فقط', // omitted source metadata remains unchanged
})
```

Scope and target are immutable. A general `UNIVERSITY` requirement needs only `contentAr` and may be published without source metadata. For scoped requirements, submit `scope: 'STUDY_LEVEL'` with `studyLevel`, or `scope: 'PROGRAM'` with `programId`; the selected program must belong to that University. `officialSourceUrl` and `verifiedAt` are optional on create and patch, are preserved when omitted, and retain HTTPS/non-future validation when supplied. Arabic multiline content is preserved. Archive instead of deleting.

For gallery management, upload separately and explicitly attach the returned secure URL:

```ts
const uploaded = await uploadUniversityImage(file) // existing /admin/uploads/images flow
const attached = await adminApi.post(`/admin/universities/${universityId}/gallery`, {
  imageUrl: uploaded.secureUrl,
  altAr: altAr || null,
  altEn: altEn || null,
  status: 'DRAFT',
})

await adminApi.patch(`/admin/university-gallery/${attached.data.data.id}`, { status: 'PUBLISHED' })
await adminApi.patch(`/admin/universities/${universityId}/gallery/order`, { orderedIds })
await adminApi.delete(`/admin/university-gallery/${galleryImageId}`)
```

Uploading alone never attaches an image. Reorder must include every non-archived association for that University. DELETE detaches only the database association; it does not delete Cloudinary data or the University cover image.

## Admin Activity Audit Logs

Only a signed-in `SUPER_ADMIN` can read the append-only audit collection:

```ts
if (me.data.data.user.role === 'SUPER_ADMIN') {
  const audit = await adminApi.get('/admin/audit-logs', {
    params: {
      page: 1,
      limit: 20,
      actorId: selectedAdminId || undefined,
      action: selectedAction || undefined,
      resourceType: selectedResourceType || undefined,
      from: fromDate?.toISOString(),
      to: toDate?.toISOString(),
    },
  })
}
```

Results are newest-first with `createdAt` and `id` as deterministic sort keys. Supported `resourceType` values also include `UNIVERSITY_ADMISSION_REQUIREMENT` and `UNIVERSITY_GALLERY_IMAGE`. University-detail actions include `university_admission_requirement.created|updated|published|archived`, `university_gallery_image.attached|updated|published|detached`, and `university_gallery.reordered` in addition to the existing content, FAQ, submission, Admin, settings, program, major, and city actions.

Audit metadata contains only safe transition context and changed field names. It never contains content values, full request bodies, student messages, contact details, internal-note text, passwords, tokens, cookies, or credentials. Treat HTTP `403` for an `ADMIN` audit request as an authorization result, not a session failure. The Admin Dashboard must not offer audit modification or deletion controls.

## Manage Existing Admin Accounts

Render these controls only when `/auth/me` reports `SUPER_ADMIN`:

```ts
const accounts = await adminApi.get('/admin/users', {
  params: { page: 1, limit: 20 },
})

await adminApi.post('/admin/users', {
  name: 'New Administrator',
  email: 'new.admin@example.invalid',
  password: 'StrongPassword123',
  role: 'ADMIN',
})

await adminApi.patch(`/admin/users/${targetAdminId}`, {
  isActive: false,
})

await adminApi.patch(`/admin/users/${targetAdminId}`, {
  role: 'SUPER_ADMIN',
})

await adminApi.patch(`/admin/users/${targetAdminId}`, {
  name: 'Updated Admin Name',
  email: 'updated.admin@example.invalid',
})
```

`POST /admin/users` accepts exactly `{ name, email, password, role }` and returns HTTP `201` with only `{ id, name, email, role, isActive }`. Name whitespace is normalized; email is trimmed/lowercased and must be unique; password must be 12–128 characters with lowercase, uppercase, and numeric characters. A duplicate email returns `409 ADMIN_EMAIL_ALREADY_EXISTS`. Never render, cache, log, or expect a password, password hash, session record, refresh credential, or token in the response; no credential email is sent.

Send exactly one update group per PATCH request: `isActive`, `role`, or one/both of `name` and `email`. Never combine identity fields with role or activation fields. Name whitespace is normalized; email is trimmed/lowercased and must be unique. `409 ADMIN_EMAIL_ALREADY_EXISTS` means another account already owns the email. The response exposes only `id`, `name`, `email`, `role`, and `isActive`.

Self-deactivation and self-demotion return `409`. The Backend also preserves at least one active SUPER_ADMIN under concurrent requests. Deactivation revokes refresh sessions and advances the account security version, so access cookies issued before deactivation remain invalid even after a later reactivation. A role change also takes effect without waiting for the access JWT to expire. An identity-only email change does not revoke sessions because cookies identify the immutable account UUID; the new email is used at the next login and invalidates outstanding recovery challenges. Do not offer account deletion UI.

## Password Recovery

Use the three unauthenticated Auth operations in sequence. All request bodies require the approved Admin origin and `Content-Type: application/json`; do not put OTPs or reset authorizations in URLs, analytics, logs, or browser storage.

```ts
const requested = await adminApi.post('/auth/password-recovery/request', { email })
// Always show the same success message. Do not infer whether the account exists.
const { challengeId } = requested.data.data

const verified = await adminApi.post('/auth/password-recovery/verify', {
  challengeId,
  otp: sixDigitCode,
})

await adminApi.post('/auth/password-recovery/reset', {
  challengeId,
  resetAuthorization: verified.data.data.resetAuthorization,
  newPassword,
})
```

The request response is always `202` with the same generic message and an opaque UUID `challengeId`. It is returned for every valid request—even if the address is unknown, inactive, cooldown-limited, or rate-limited—so its presence and format do not reveal account existence. Keep `challengeId` and `resetAuthorization` only in short-lived component memory, clear them on failure/navigation, and send the user to login after reset. OTPs expire after 10 minutes, allow five verification attempts, and the reset authorization is single-use for 10 minutes. A successful reset invalidates all prior access/refresh sessions and outstanding recovery challenges. Browser clients must not attempt to supply a client-IP header; Vercel determines the IP rate-limit bucket at the trusted platform boundary.

SUPER_ADMIN may request recovery delivery for another active account with `POST /auth/admin/users/{id}/password-recovery`. Show only the same generic acknowledgement and refresh the audit view if permitted; never render or request an OTP, reset authorization, temporary password, or target email override. ADMIN must not see this control.

## Public Site Settings

## Admin redesign completion handoff

- **TA-47 Country Study Guide:** Country create/PATCH accepts optional `studyGuideSections: [{ section: 'ACADEMIC_SYSTEM'|'ADMISSION_DOCUMENTS'|'COSTS_STUDENT_LIFE', contentAr: string|null }]`. Supplied slots are atomically upserted; omitted slots are untouched and `null` clears a slot to an empty draft. Country Admin/detail responses expose legacy and fixed-slot rows as `studyGuideSections`; the Public detail exposes `studyGuide`.
- **TA-51/TA-52 Scholarship content:** `summaryAr?: string|null` is independently stored and returned by Admin/Public Scholarship detail. A non-empty `summaryAr` is mandatory when a new Scholarship is created as `PUBLISHED`, or when a DRAFT/ARCHIVED Scholarship moves to `PUBLISHED`; it remains optional in DRAFT and legacy published records without it remain readable and independently editable. `descriptionAr` and `requirementsAr` reject executable markup (`script`, event attributes, and javascript URLs).
- **TA-53 Services:** Service create/PATCH accepts optional `detailItems` with `{ id?, kind: 'STEP'|'BENEFIT', titleAr, descriptionAr?, iconKey? }`. Omitted items are never cleared. Public service detail returns `stepsAr` and `benefitsAr`, each deterministically ordered.
- **TA-55/TA-56 Universities:** `summaryAr?: string|null` is independent of `overviewAr` and is returned in Admin/Public University payloads. A non-empty `summaryAr` is mandatory when a new University is created as `PUBLISHED`, or when a DRAFT/ARCHIVED University moves to `PUBLISHED`; it remains optional in DRAFT and legacy published records without it remain readable and independently editable.
- **TA-59 Academic Majors:** `PATCH|DELETE /admin/academic-majors/{id}`. PATCH keeps id/slug unless slug is supplied. DELETE returns 409 when any University Program references the major.
- **TA-62 Cities:** `PATCH|DELETE /admin/cities/{id}`. Country changes are rejected when Universities reference the city; DELETE returns 409 for referenced cities.
- **TA-63 FAQs:** PATCH accepts `scope` and `parentId` only as a pair and atomically relinks/reorders. `DELETE /admin/faqs/{id}` permits only DRAFT/ARCHIVED records; PUBLISHED returns 409.
- **TA-65 Site Settings:** Admin/Public settings include nullable `whatsappPhone`, independently validated as E.164 (for example `+963...`). Omitted PATCH fields preserve values; explicit `null` clears.

The Public Website can read allowlisted organizational information without cookies:

```ts
const settings = await publicApi.get('/site-settings')
```

Before the singleton is initialized, every field and `updatedAt` is `null`. Fields are `academyNameAr`, `academyNameEn`, `contactEmail`, `contactPhone`, `addressAr`, `addressEn`, `facebookUrl`, `instagramUrl`, `linkedinUrl`, `youtubeUrl`, and `updatedAt`.

A SUPER_ADMIN can update or clear selected fields:

```ts
await adminApi.patch('/admin/site-settings', {
  contactEmail: 'contact@example.com',
  facebookUrl: 'https://www.facebook.com/tareeqacademy',
  addressEn: null,
})
```

Only allowlisted fields are accepted. Social links must use HTTPS and the documented provider domain. Do not build UI for arbitrary settings, environment variables, credentials, API keys, or infrastructure configuration.

## Anonymous Analytics Integration

Only emit analytics after the Public Website has applied its consent policy. The Backend does not set an analytics cookie and does not infer consent. Generate a random `visitorId` UUID for the consented browser, a new random `sessionId` UUID for each browser session, and a unique `eventId` UUID for every event. Do not derive identifiers from IP addresses, user agents, device traits, account data, or other fingerprinting inputs.

```ts
await publicApi.post('/analytics/events', {
  eventId: crypto.randomUUID(),
  visitorId,
  sessionId,
  type: 'PAGE_VIEW',
  path: '/scholarships/romania-government',
  referrerHost: 'www.google.com',
  referrerPath: '/search',
  utmSource: 'google',
  utmMedium: 'cpc',
  utmCampaign: 'fall-scholarships',
  occurredAt: new Date().toISOString(),
})
```

Supported types are `PAGE_VIEW`, `CTA_CLICK`, `ENGAGEMENT`, `APPLICATION_SUBMITTED`, and `INQUIRY_SUBMITTED`. CTA events require one of `APPLY_NOW`, `REQUEST_CONSULTATION`, `CONTACT_US`, `VIEW_UNIVERSITY`, `VIEW_SCHOLARSHIP`, or `VIEW_SERVICE`. Engagement events require `SCROLL_50`, `SCROLL_90`, `ACTIVE_30_SECONDS`, or `ACTIVE_60_SECONDS`.

Send relative paths without query strings or fragments. Parse referrers in the browser and send only the hostname and optional path. Never send names, emails, phones, form values, messages, full URLs, arbitrary metadata, or identifiers from URL queries. A `202` response means the allowlisted event was accepted; `data.duplicate=true` means that `eventId` was already stored. Client-reported conversion events should be emitted only after the corresponding submission API returned `201`, but they are still anonymous browser reports rather than proof of database persistence.

SUPER_ADMIN dashboards can query:

```ts
const summary = await adminApi.get('/admin/analytics/summary', {
  params: { from: '2026-10-01', to: '2026-10-31', granularity: 'day', topLimit: 10 },
})

const journeys = await adminApi.get('/admin/analytics/journeys', {
  params: { from: '2026-10-01', to: '2026-10-31', page: 1, limit: 10 },
})
```

Ranges are inclusive UTC calendar dates and may span at most 366 days. Summary responses explicitly separate `clientReportedConversions` from `serverVerifiedConversions`; do not merge these labels in the UI. Client conversions are deduplicated by anonymous session, while server-verified totals come from application and inquiry rows and cannot be attributed to a journey. Journey steps are capped at 100 and expose only the event allowlist.

Traffic-source rows group page views by the event's UTM/referrer attribution. If the frontend changes attribution values during one session, that session can appear in more than one source row, so source-row session totals are not guaranteed to sum to the overall session count.

## Responses and Validation

Success responses use one envelope:

```json
{
  "success": true,
  "data": {}
}
```

Collections include `data.items` and `data.pagination`. Content and submission pagination defaults to `page=1&limit=12` with a maximum of 50. Public FAQ pagination defaults to `page=1&limit=5`; Admin FAQ pagination defaults to `page=1&limit=50`; both have a maximum of 100. Admin-account pagination defaults to `page=1&limit=20` with a maximum of 50. Audit pagination defaults to `page=1&limit=20` with a maximum of 100.

Field-level validation errors are safe to bind to forms:

```json
{
  "success": false,
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "The request contains invalid fields.",
    "details": {
      "fields": {
        "titleAr": ["Invalid input: expected string, received undefined"]
      }
    }
  }
}
```

```ts
import axios from 'axios'

export function apiError(error: unknown) {
  if (!axios.isAxiosError(error)) return null
  return {
    code: error.response?.data?.error?.code,
    message: error.response?.data?.error?.message,
    fields: error.response?.data?.error?.details?.fields,
    requestId: error.response?.headers['x-request-id'],
  }
}
```

Important codes include `VALIDATION_ERROR`, `AUTHENTICATION_REQUIRED`, `INVALID_CREDENTIALS`, `INVALID_REFRESH_SESSION`, `CSRF_VALIDATION_FAILED`, `CONTENT_NOT_FOUND`, `RELATIONSHIP_INVALID`, `COUNTRY_UNAVAILABLE`, `UNIVERSITY_UNAVAILABLE`, `SCHOLARSHIP_UNAVAILABLE`, `APPLICATION_NOT_FOUND`, `INQUIRY_NOT_FOUND`, `SUBMISSION_RATE_LIMITED`, `PUBLICATION_REQUIREMENTS_NOT_MET`, `SLUG_CONFLICT`, and `PUBLISHED_SLUG_IMMUTABLE`.

## Article Editor Contract

Article bodies are flat, plain-text blocks rather than native TipTap/ProseMirror JSON:

```json
[
  { "type": "heading2", "text": "عنوان القسم" },
  { "type": "paragraph", "text": "فقرة نصية آمنة." }
]
```

Allowed types are `paragraph`, `heading2`, `heading3`, `bulleted-list`, `numbered-list`, and `quote`. A restricted TipTap editor needs a small adapter at its API boundary. Unsupported marks, embedded media, nested lists, and arbitrary HTML cannot be preserved by the current contract.

### Related Scholarship selection

Article Admin detail responses include the ordered `scholarshipIds` array. Send it on create or update to replace the complete selection in exactly that order:

```json
{
  "scholarshipIds": [
    "9f414dec-fcbc-49dd-994f-086d2ef40e1f",
    "3cc47225-ad1b-42d3-88a7-f8fac69af82c"
  ]
}
```

- Omit both `scholarshipIds` and `scholarshipId` during an unrelated PATCH to preserve all links.
- Send `scholarshipIds: []` to clear all links.
- IDs must be unique UUIDs for existing Scholarships; the array order is the public card order.
- Legacy clients may keep sending only nullable `scholarshipId`, which maps to zero or one link.
- If both fields are sent, `scholarshipId` must equal the first array entry; `scholarshipId: null` is valid only with an empty array.

The public Article detail response contains a derived, read-only `relatedScholarships` collection. Do not derive public cards from Admin selections: the API excludes DRAFT and ARCHIVED Scholarships while retaining published CLOSED opportunities.

```json
{
  "success": true,
  "data": {
    "slug": "study-in-germany",
    "scholarshipId": "9f414dec-fcbc-49dd-994f-086d2ef40e1f",
    "relatedScholarships": [
      {
        "id": "9f414dec-fcbc-49dd-994f-086d2ef40e1f",
        "slug": "daad-scholarship",
        "titleAr": "منحة داد",
        "imageUrl": "https://res.cloudinary.com/example/image/upload/daad.webp",
        "country": {
          "id": "f87b99b7-38a3-4a4a-a085-411df5e5549e",
          "slug": "germany",
          "nameAr": "ألمانيا"
        },
        "effectiveApplicationStatus": "OPEN"
      }
    ]
  }
}
```

Render the returned order directly. The collection can be empty; `country` and `imageUrl` can be `null`. Article list responses intentionally do not include `scholarshipIds` or `relatedScholarships`.

## Country, Service, and Scholarship detail sections

`GET /countries/{slug}` returns `studentFacts` with exactly four nullable strings — `studyLanguageAr`, `tuitionSummaryAr`, `admissionSummaryAr`, and `applicationDatesSummaryAr` — plus optional `overviewImageUrl`/`overviewImageAltAr`, and `studyGuide` (an empty ordered array when unset). Each guide row preserves its fixed `section` identifier, rich-text `bodyAr`, and `displayOrder`; Country detail is PUBLISHED-only. `GET /services/{slug}` returns ordered `stepsAr` and `benefitsAr`; `GET /scholarships/{slug}` returns ordered `benefitsAr`, `requirementItemsAr`, and `applicationStepsAr`. These public collections are visible only when their parent record is PUBLISHED.

Admins use `GET`/`POST`/`PATCH .../order` at `/admin/countries/{countryId}/study-guide`, `/admin/services/{serviceId}/service-detail-items`, and `/admin/scholarships/{scholarshipId}/scholarship-detail-items`; individual entries use their corresponding `/admin/{collection}/{id}` PATCH and DELETE routes. Reorder requests must supply the complete, duplicate-free ID set for one parent and kind. Monetary Scholarship benefits require currency, coverage period, official source URL, and verification time.

`GET /scholarships/filter-options` returns pagination-independent PUBLISHED `studyLevels` and `fundingTypes` with canonical `value`, `count`, and `labelAr`. Recognized production values include `ASSOCIATE_BACHELOR_MASTER_PHD`, `BACHELOR_MASTER_PHD`, `MASTER`, `GOVERNMENT_FUNDED`, `GOVERNMENT_FUNDED_FULL`, and `TUITION_AND_STIPEND`; unknown stored values have `labelAr: null` and must not receive a guessed label.

## Postman and Detailed Reference

The repository includes:

- `docs/postman/tareeq-api.postman_collection.json` — all 149 operations.
- `docs/postman/tareeq-api.read-only-smoke.postman_collection.json` — Health plus five safe public list requests.
- Local and Vercel Postman environments. The Vercel environment uses the production custom API and Admin origins.

The complete Collection labels state-changing operations `[MANUAL]`. Do not run them through a production Collection Runner. Let Postman manage cookies; do not extract tokens.

Use Scalar for required fields, schemas, examples, role/security indicators, and documented errors. Use `X-Request-Id` when reporting an unexpected server response.
