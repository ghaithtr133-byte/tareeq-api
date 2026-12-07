import { z } from '@hono/zod-openapi'

import { normalizedEmailSchema, strongPasswordSchema } from '../auth/schemas.js'
import { errorResponseSchema, successEnvelopeSchema } from '../shared/http.js'

export const managedAdminRoleSchema = z
  .enum(['ADMIN', 'SUPER_ADMIN'])
  .openapi('ManagedAdminRole')

export const adminAccountSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  email: z.email(),
  role: managedAdminRoleSchema,
  isActive: z.boolean(),
}).openapi('ManagedAdminAccount')

const paginationSchema = z.object({
  page: z.number().int(),
  limit: z.number().int(),
  total: z.number().int(),
  totalPages: z.number().int(),
})

export const adminAccountListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).optional().default(1).openapi({
    description: 'One-based page number.', example: 1,
  }),
  limit: z.coerce.number().int().min(1).max(50).optional().default(20).openapi({
    description: 'Items per page. Maximum 50.', example: 20,
  }),
  sortBy: z.enum(['name', 'email', 'role', 'isActive']).optional().openapi({
    description: 'Administrative table field to sort by. Defaults to name when omitted.', example: 'name',
  }),
  sortOrder: z.enum(['asc', 'desc']).optional().openapi({
    description: 'Sort direction. Defaults to asc when sortBy is supplied.', example: 'asc',
  }),
}).strict()

export const adminAccountIdParamSchema = z.object({
  id: z.uuid().openapi({
    description: 'Target administrator UUID.',
    example: 'a4a2ec6a-c2e0-48ca-99e4-d11353120b20',
  }),
})

export const adminDisplayNameSchema = z.string().trim().min(1).max(200)
  .transform((value) => value.replace(/\s+/g, ' '))
  .openapi({
    description: 'Administrator display name. Leading, trailing, and repeated whitespace is normalized.',
    example: 'Admin Name',
  })

export const adminAccountCreateSchema = z.object({
  name: adminDisplayNameSchema,
  email: normalizedEmailSchema,
  password: strongPasswordSchema,
  role: managedAdminRoleSchema,
}).strict().openapi('AdminAccountCreateRequest')

export const adminAccountUpdateSchema = z.union([
  z.object({ isActive: z.boolean() }).strict(),
  z.object({ role: managedAdminRoleSchema }).strict(),
  z.object({
    name: adminDisplayNameSchema.optional(),
    email: normalizedEmailSchema.optional(),
  }).strict().refine(
    (value) => value.name !== undefined || value.email !== undefined,
    { message: 'Provide at least one of name or email.' },
  ),
]).openapi('AdminAccountUpdateRequest')

export const adminAccountResponseSchema = successEnvelopeSchema(
  adminAccountSchema,
).openapi('ManagedAdminAccountResponse')

export const adminAccountListResponseSchema = successEnvelopeSchema(z.object({
  items: z.array(adminAccountSchema),
  pagination: paginationSchema,
})).openapi('ManagedAdminAccountListResponse')

const errorContent = (example: unknown) => ({
  'application/json': { schema: errorResponseSchema, example },
})

export const adminManagementErrorResponses = {
  400: {
    description: 'The pagination, target identifier, or update body is invalid.',
    content: errorContent({
      success: false,
      error: {
        code: 'VALIDATION_ERROR',
        message: 'The request contains invalid fields.',
        details: { fields: { role: ['Invalid option.'] } },
      },
    }),
  },
  401: {
    description: 'Authentication is required.',
    content: errorContent({
      success: false,
      error: { code: 'AUTHENTICATION_REQUIRED', message: 'Authentication is required.', details: {} },
    }),
  },
  403: {
    description: 'SUPER_ADMIN permission and a trusted Admin origin are required.',
    content: errorContent({
      success: false,
      error: { code: 'FORBIDDEN', message: 'Insufficient permissions.', details: {} },
    }),
  },
  404: {
    description: 'The target administrator does not exist.',
    content: errorContent({
      success: false,
      error: { code: 'ADMIN_ACCOUNT_NOT_FOUND', message: 'Administrator account not found.', details: {} },
    }),
  },
  409: {
    description: 'The requested change violates administrator safety invariants, conflicts with an existing email, or changes nothing.',
    content: errorContent({
      success: false,
      error: {
        code: 'ADMIN_EMAIL_ALREADY_EXISTS',
        message: 'An administrator account already uses that email address.',
        details: {},
      },
    }),
  },
  415: {
    description: 'The request body is not JSON.',
    content: errorContent({
      success: false,
      error: { code: 'UNSUPPORTED_MEDIA_TYPE', message: 'Content-Type must be application/json.', details: {} },
    }),
  },
} as const
