import { getPrisma } from '../database/client.js'
import { type AdminUser, Prisma } from '../generated/prisma/client.js'
import type { AuditIntent } from '../audit/types.js'
import type {
  AvailableScholarshipReference,
  GeneralInquiryInput,
  GeneralInquiryRecord,
  StudentApplicationInput,
  StudentApplicationRecord,
  SubmissionListQuery,
  SubmissionRepository,
  SubmissionUpdate,
} from './types.js'

const skipFor = (query: SubmissionListQuery) => (query.page - 1) * query.limit

const orderByFor = (sort: SubmissionListQuery['sort']) => {
  switch (sort) {
    case 'oldest': return [{ createdAt: 'asc' as const }, { id: 'asc' as const }]
    case 'updated': return [{ updatedAt: 'desc' as const }, { id: 'asc' as const }]
    case 'newest': return [{ createdAt: 'desc' as const }, { id: 'asc' as const }]
  }
}

const explicitOrderBy = (query: SubmissionListQuery) => query.sortBy
  ? [{ [query.sortBy]: query.sortOrder ?? 'asc' }, { id: 'asc' as const }]
  : undefined

const asApplication = (value: unknown) => value as StudentApplicationRecord
const asInquiry = (value: unknown) => value as GeneralInquiryRecord
const EMAIL_RETRY_WINDOW_MS = 23 * 60 * 60 * 1_000

const notificationTiming = (now: Date) => ({
  nextAttemptAt: now,
  retryUntil: new Date(now.getTime() + EMAIL_RETRY_WINDOW_MS),
})

const auditData = (audit: AuditIntent, resourceId: string) => ({
  ...audit,
  resourceId,
  metadata: audit.metadata as Prisma.InputJsonValue,
})

const lockMutationActor = async (
  transaction: Prisma.TransactionClient,
  actorAdminId: string,
  permittedRoles: readonly ('ADMIN' | 'SUPER_ADMIN')[],
) => {
  const actors = await transaction.$queryRaw<Array<Pick<AdminUser, 'role' | 'isActive'>>>`
    SELECT "role", "isActive"
    FROM "AdminUser"
    WHERE "id" = ${actorAdminId}::uuid
    FOR UPDATE
  `
  const actor = actors[0]
  return Boolean(actor?.isActive && permittedRoles.includes(actor.role))
}

export class PrismaSubmissionRepository implements SubmissionRepository {
  async consumeRateLimit(
    scope: 'applications' | 'inquiries',
    identifierHash: string,
    windowStartedAt: Date,
    expiresAt: Date,
    limit: number,
  ) {
    const prisma = getPrisma()
    await prisma.$executeRaw`
      DELETE FROM "PublicSubmissionRateLimit"
      WHERE ("scope", "identifierHash", "windowStartedAt") IN (
        SELECT "scope", "identifierHash", "windowStartedAt"
        FROM "PublicSubmissionRateLimit"
        WHERE "expiresAt" < NOW()
        ORDER BY "expiresAt" ASC
        LIMIT 100
      )
    `
    const buckets = await prisma.$queryRaw<Array<{ count: number | bigint }>>(
      Prisma.sql`
        INSERT INTO "PublicSubmissionRateLimit" (
          "scope", "identifierHash", "windowStartedAt", "count", "expiresAt", "updatedAt"
        ) VALUES (
          ${scope}, ${identifierHash}, ${windowStartedAt}, 1, ${expiresAt}, NOW()
        )
        ON CONFLICT ("scope", "identifierHash", "windowStartedAt")
        DO UPDATE SET
          "count" = "PublicSubmissionRateLimit"."count" + 1,
          "expiresAt" = EXCLUDED."expiresAt",
          "updatedAt" = NOW()
        RETURNING "count"
      `,
    )
    return Number(buckets[0]?.count ?? limit + 1) <= limit
  }

  async findPublishedCountry(id: string) {
    return getPrisma().country.findFirst({
      where: { id, status: 'PUBLISHED' },
      select: { id: true },
    })
  }

  async findPublishedUniversity(id: string) {
    return getPrisma().university.findFirst({
      where: { id, status: 'PUBLISHED' },
      select: { id: true, countryId: true },
    })
  }

  async findAvailableScholarship(
    id: string,
    now: Date,
  ): Promise<AvailableScholarshipReference | null> {
    return getPrisma().scholarship.findFirst({
      where: {
        id,
        status: 'PUBLISHED',
        applicationStatus: 'OPEN',
        OR: [{ verifiedDeadline: null }, { verifiedDeadline: { gte: now } }],
      },
      select: { id: true, countryId: true, universityId: true },
    })
  }

  async createApplication(
    data: Omit<StudentApplicationInput, 'privacyAccepted' | 'website'> & {
      privacyAcceptedAt: Date
    },
  ) {
    return getPrisma().$transaction(async (transaction) => {
      const record = await transaction.studentApplication.create({ data })
      const admins = await transaction.adminUser.findMany({
        where: { isActive: true, role: { in: ['ADMIN', 'SUPER_ADMIN'] } },
        select: { id: true, email: true },
      })
      const timing = notificationTiming(data.privacyAcceptedAt)
      await transaction.emailNotification.createMany({
        data: [
          {
            type: 'APPLICATION_STUDENT',
            applicationId: record.id,
            recipient: record.email,
            idempotencyKey: `application-student/${record.id}`,
            ...timing,
          },
          ...admins.map((admin) => ({
            type: 'APPLICATION_ADMIN' as const,
            applicationId: record.id,
            adminUserId: admin.id,
            recipient: admin.email,
            idempotencyKey: `application-admin/${record.id}/${admin.id}`,
            ...timing,
          })),
        ],
      })
      return asApplication(record)
    }, { maxWait: 15_000, timeout: 15_000 })
  }

  async createInquiry(
    data: Omit<GeneralInquiryInput, 'privacyAccepted' | 'website'> & {
      privacyAcceptedAt: Date
    },
  ) {
    return getPrisma().$transaction(async (transaction) => {
      const record = await transaction.generalInquiry.create({ data })
      const admins = await transaction.adminUser.findMany({
        where: { isActive: true, role: { in: ['ADMIN', 'SUPER_ADMIN'] } },
        select: { id: true, email: true },
      })
      const timing = notificationTiming(data.privacyAcceptedAt)
      await transaction.emailNotification.createMany({
        data: [
          {
            type: 'INQUIRY_STUDENT',
            inquiryId: record.id,
            recipient: record.email,
            idempotencyKey: `inquiry-student/${record.id}`,
            ...timing,
          },
          ...admins.map((admin) => ({
            type: 'INQUIRY_ADMIN' as const,
            inquiryId: record.id,
            adminUserId: admin.id,
            recipient: admin.email,
            idempotencyKey: `inquiry-admin/${record.id}/${admin.id}`,
            ...timing,
          })),
        ],
      })
      return asInquiry(record)
    }, { maxWait: 15_000, timeout: 15_000 })
  }

  async listApplications(query: SubmissionListQuery) {
    const where = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.applicationType ? { applicationType: query.applicationType } : {}),
    }
    const prisma = getPrisma()
    const [items, total] = await Promise.all([
      prisma.studentApplication.findMany({
        where,
        orderBy: (explicitOrderBy(query) as Prisma.StudentApplicationOrderByWithRelationInput[] | undefined) ?? orderByFor(query.sort),
        skip: skipFor(query),
        take: query.limit,
      }),
      prisma.studentApplication.count({ where }),
    ])
    return { items: items.map(asApplication), total }
  }

  async listInquiries(query: SubmissionListQuery) {
    const where = query.status ? { status: query.status } : {}
    const prisma = getPrisma()
    const [items, total] = await Promise.all([
      prisma.generalInquiry.findMany({
        where,
        orderBy: (explicitOrderBy(query) as Prisma.GeneralInquiryOrderByWithRelationInput[] | undefined) ?? orderByFor(query.sort),
        skip: skipFor(query),
        take: query.limit,
      }),
      prisma.generalInquiry.count({ where }),
    ])
    return { items: items.map(asInquiry), total }
  }

  async findApplication(id: string) {
    const record = await getPrisma().studentApplication.findUnique({ where: { id } })
    return record ? asApplication(record) : null
  }

  async findInquiry(id: string) {
    const record = await getPrisma().generalInquiry.findUnique({ where: { id } })
    return record ? asInquiry(record) : null
  }

  async updateApplication(
    id: string,
    data: SubmissionUpdate,
    audit: AuditIntent,
  ) {
    return getPrisma().$transaction(async (transaction) => {
      if (!await lockMutationActor(transaction, audit.actorAdminId, ['ADMIN', 'SUPER_ADMIN'])) {
        return { outcome: 'ACTOR_FORBIDDEN' as const }
      }
      const updated = await transaction.studentApplication.updateMany({
        where: { id },
        data,
      })
      if (updated.count !== 1) return { outcome: 'NOT_FOUND' as const }
      const record = await transaction.studentApplication.findUniqueOrThrow({ where: { id } })
      await transaction.adminAuditLog.create({ data: auditData(audit, id) })
      return { outcome: 'UPDATED' as const, record: asApplication(record) }
    })
  }

  async updateInquiry(
    id: string,
    data: SubmissionUpdate,
    audit: AuditIntent,
  ) {
    return getPrisma().$transaction(async (transaction) => {
      if (!await lockMutationActor(transaction, audit.actorAdminId, ['ADMIN', 'SUPER_ADMIN'])) {
        return { outcome: 'ACTOR_FORBIDDEN' as const }
      }
      const updated = await transaction.generalInquiry.updateMany({
        where: { id },
        data,
      })
      if (updated.count !== 1) return { outcome: 'NOT_FOUND' as const }
      const record = await transaction.generalInquiry.findUniqueOrThrow({ where: { id } })
      await transaction.adminAuditLog.create({ data: auditData(audit, id) })
      return { outcome: 'UPDATED' as const, record: asInquiry(record) }
    })
  }

  async deleteApplication(id: string, audit: AuditIntent) {
    return getPrisma().$transaction(async (transaction) => {
      if (!await lockMutationActor(transaction, audit.actorAdminId, ['SUPER_ADMIN'])) {
        return { outcome: 'ACTOR_FORBIDDEN' as const }
      }
      const existing = await transaction.$queryRaw<Array<{ id: string }>>`
        SELECT "id" FROM "StudentApplication" WHERE "id" = ${id}::uuid FOR UPDATE
      `
      if (!existing[0]) return { outcome: 'NOT_FOUND' as const }
      const notifications = await transaction.emailNotification.deleteMany({ where: { applicationId: id } })
      await transaction.studentApplication.delete({ where: { id } })
      await transaction.adminAuditLog.create({ data: auditData({
        ...audit,
        metadata: { ...audit.metadata, emailNotificationCount: notifications.count },
      }, id) })
      return { outcome: 'DELETED' as const, id, emailNotificationCount: notifications.count }
    })
  }

  async deleteInquiry(id: string, audit: AuditIntent) {
    return getPrisma().$transaction(async (transaction) => {
      if (!await lockMutationActor(transaction, audit.actorAdminId, ['SUPER_ADMIN'])) {
        return { outcome: 'ACTOR_FORBIDDEN' as const }
      }
      const existing = await transaction.$queryRaw<Array<{ id: string }>>`
        SELECT "id" FROM "GeneralInquiry" WHERE "id" = ${id}::uuid FOR UPDATE
      `
      if (!existing[0]) return { outcome: 'NOT_FOUND' as const }
      const notifications = await transaction.emailNotification.deleteMany({ where: { inquiryId: id } })
      await transaction.generalInquiry.delete({ where: { id } })
      await transaction.adminAuditLog.create({ data: auditData({
        ...audit,
        metadata: { ...audit.metadata, emailNotificationCount: notifications.count },
      }, id) })
      return { outcome: 'DELETED' as const, id, emailNotificationCount: notifications.count }
    })
  }
}
