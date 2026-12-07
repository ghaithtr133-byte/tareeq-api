import type { AdminRole } from '../auth/types.js'

export type AdminAccount = {
  id: string
  name: string
  email: string
  role: AdminRole
  isActive: boolean
}

export type AdminAccountListQuery = {
  page: number
  limit: number
  sortBy?: 'name' | 'email' | 'role' | 'isActive'
  sortOrder?: 'asc' | 'desc'
}

export type AdminAccountListResult = {
  items: AdminAccount[]
  total: number
}

export type AdminAccountChange =
  | { isActive: boolean; role?: never }
  | { role: AdminRole; isActive?: never }
  | {
      name?: string
      email?: string
      role?: never
      isActive?: never
    }

export type AdminAccountCreateInput = {
  name: string
  email: string
  password: string
  role: AdminRole
}

export type AdminAccountCreatePersistenceInput = Omit<AdminAccountCreateInput, 'password'> & {
  passwordHash: string
}

export type AdminAccountUpdateResult =
  | { outcome: 'UPDATED'; account: AdminAccount }
  | {
      outcome:
        | 'NOT_FOUND'
        | 'ACTOR_FORBIDDEN'
        | 'SELF_DEACTIVATION_FORBIDDEN'
        | 'SELF_DEMOTION_FORBIDDEN'
        | 'LAST_ACTIVE_SUPER_ADMIN'
        | 'EMAIL_ALREADY_EXISTS'
        | 'UNCHANGED'
    }

export type AdminAccountCreateResult =
  | { outcome: 'CREATED'; account: AdminAccount }
  | { outcome: 'ACTOR_FORBIDDEN' | 'EMAIL_ALREADY_EXISTS' }

export interface AdminManagementRepository {
  list(query: AdminAccountListQuery): Promise<AdminAccountListResult>
  create(
    actorAdminId: string,
    input: AdminAccountCreatePersistenceInput,
  ): Promise<AdminAccountCreateResult>
  update(
    actorAdminId: string,
    targetAdminId: string,
    change: AdminAccountChange,
    now: Date,
  ): Promise<AdminAccountUpdateResult>
}
