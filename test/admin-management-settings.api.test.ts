import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { AdminManagementService } from '../src/admin-management/service.js'
import type { AdminManagementRuntime } from '../src/admin-management/runtime.js'
import { AuditService } from '../src/audit/service.js'
import type { AuditRuntime } from '../src/audit/runtime.js'
import { ACCESS_COOKIE_NAME, REFRESH_COOKIE_NAME } from '../src/auth/constants.js'
import { hashRefreshToken, signAccessToken, verifyPassword } from '../src/auth/crypto.js'
import type { AuthRuntime } from '../src/auth/runtime.js'
import { AuthService } from '../src/auth/service.js'
import type { AdminRole } from '../src/auth/types.js'
import { createApp } from '../src/app.js'
import type { AuthConfig } from '../src/config/env.js'
import type { SiteSettingsRuntime } from '../src/site-settings/runtime.js'
import { SiteSettingsService } from '../src/site-settings/service.js'
import { InMemoryAuditRepository } from './helpers/in-memory-audit-repository.js'
import { InMemoryAuthRepository } from './helpers/in-memory-auth-repository.js'
import { InMemorySiteSettingsRepository } from './helpers/in-memory-site-settings-repository.js'

const ORIGIN = 'http://localhost:3001'
const PUBLIC_ORIGIN = 'http://localhost:3002'
const SUPER_ONE_ID = '11111111-1111-4111-8111-111111111111'
const SUPER_TWO_ID = '22222222-2222-4222-8222-222222222222'
const ADMIN_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const TARGET_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const JWT_SECRET = 'task-nine-test-secret-longer-than-thirty-two-characters'
const FIXED_NOW = new Date('2026-11-01T10:00:00.000Z')

const config: AuthConfig = {
  databaseUrl: 'postgresql://unused:unused@localhost:5432/unused',
  jwtSecret: JWT_SECRET,
  allowedOrigins: [ORIGIN],
  publicAllowedOrigins: [PUBLIC_ORIGIN],
  isProduction: false,
}

const account = (
  id: string,
  role: AdminRole,
  name: string,
) => ({
  id,
  name,
  email: `${name.toLowerCase().replaceAll(' ', '-')}@example.invalid`,
  passwordHash: '$argon2id$test-only-never-return',
  role,
  isActive: true,
})

describe('SUPER_ADMIN account management and site settings', () => {
  let app: ReturnType<typeof createApp>
  let audit: InMemoryAuditRepository
  let authRepository: InMemoryAuthRepository
  let superOneToken: string
  let superTwoToken: string
  let adminToken: string
  let targetToken: string

  beforeAll(async () => {
    superOneToken = await signAccessToken(
      { id: SUPER_ONE_ID, role: 'SUPER_ADMIN' },
      JWT_SECRET,
    )
    superTwoToken = await signAccessToken(
      { id: SUPER_TWO_ID, role: 'SUPER_ADMIN' },
      JWT_SECRET,
    )
    adminToken = await signAccessToken({ id: ADMIN_ID, role: 'ADMIN' }, JWT_SECRET)
    targetToken = await signAccessToken({ id: TARGET_ID, role: 'ADMIN' }, JWT_SECRET)
  })

  beforeEach(() => {
    audit = new InMemoryAuditRepository(() => new Date(FIXED_NOW))
    authRepository = new InMemoryAuthRepository(audit)
    authRepository.addUser(account(SUPER_ONE_ID, 'SUPER_ADMIN', 'Super One'))
    authRepository.addUser(account(SUPER_TWO_ID, 'SUPER_ADMIN', 'Super Two'))
    authRepository.addUser(account(ADMIN_ID, 'ADMIN', 'Regular Admin'))
    authRepository.addUser(account(TARGET_ID, 'ADMIN', 'Target Admin'))

    const authService = new AuthService(authRepository, JWT_SECRET)
    const authRuntime: AuthRuntime = {
      getConfig: () => config,
      getService: () => authService,
    }
    const adminManagementRuntime: AdminManagementRuntime = {
      getService: () => new AdminManagementService(
        authRepository,
        () => new Date(FIXED_NOW),
      ),
    }
    const auditRuntime: AuditRuntime = {
      getService: () => new AuditService(audit),
    }
    const siteSettingsService = new SiteSettingsService(
      new InMemorySiteSettingsRepository(
        authRepository,
        audit,
        () => new Date(FIXED_NOW),
      ),
    )
    const siteSettingsRuntime: SiteSettingsRuntime = {
      getService: () => siteSettingsService,
    }
    app = createApp({
      adminManagementRuntime,
      auditRuntime,
      authRuntime,
      siteSettingsRuntime,
    })
  })

  const tokenFor = (identity: 'super1' | 'super2' | 'admin' | 'target') => ({
    super1: superOneToken,
    super2: superTwoToken,
    admin: adminToken,
    target: targetToken,
  })[identity]

  const request = (
    path: string,
    identity: 'super1' | 'super2' | 'admin' | 'target',
    method = 'GET',
    body?: unknown,
  ) => app.request(path, {
    method,
    headers: {
      Origin: ORIGIN,
      Cookie: `${ACCESS_COOKIE_NAME}=${tokenFor(identity)}`,
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })

  it('restricts account management to SUPER_ADMIN and lists only safe fields', async () => {
    expect((await app.request('/api/v1/admin/users')).status).toBe(401)
    expect((await request('/api/v1/admin/users', 'admin')).status).toBe(403)

    const response = await request('/api/v1/admin/users?page=1&limit=2', 'super1')
    const body = await response.json() as {
      data: { items: unknown[]; pagination: Record<string, number> }
    }
    expect(response.status).toBe(200)
    expect(body.data.items).toHaveLength(2)
    expect(body.data.pagination).toEqual({
      page: 1,
      limit: 2,
      total: 4,
      totalPages: 2,
    })
    expect(JSON.stringify(body)).not.toMatch(/password|token|hash|session/i)
    expect((await request('/api/v1/admin/users?sortBy=email&sortOrder=asc', 'super1')).status).toBe(200)
    expect((await request('/api/v1/admin/users?sortBy=email&sortOrder=desc', 'super1')).status).toBe(200)
    expect((await request('/api/v1/admin/users?sortBy=unsafe', 'super1')).status).toBe(400)
  })

  it('creates active ADMIN and SUPER_ADMIN accounts with safe normalized responses and Argon2id passwords', async () => {
    for (const [role, suffix] of [['ADMIN', 'admin'], ['SUPER_ADMIN', 'super']] as const) {
      const password = `Strong-${suffix}-Password123`
      const response = await request('/api/v1/admin/users', 'super1', 'POST', {
        name: `  New   ${suffix}  Administrator `,
        email: `NEW.${suffix}@Example.Invalid`,
        password,
        role,
      })
      expect(response.status).toBe(201)
      const body = await response.json() as { data: { id: string; name: string; email: string; role: string; isActive: boolean } }
      expect(body.data).toMatchObject({ name: `New ${suffix} Administrator`, email: `new.${suffix}@example.invalid`, role, isActive: true })
      expect(JSON.stringify(body)).not.toMatch(/password|hash|token|session/i)
      const stored = authRepository.getUsers().find(({ id }) => id === body.data.id)
      expect(stored).toBeDefined()
      await expect(verifyPassword(stored!.passwordHash, password)).resolves.toBe(true)
      expect(stored!.passwordHash).not.toBe(password)
      const login = await app.request('/api/v1/auth/login', {
        method: 'POST',
        headers: { Origin: ORIGIN, 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: body.data.email, password }),
      })
      expect(login.status).toBe(200)
    }
    const event = audit.events.at(-1)
    expect(event).toMatchObject({ action: 'admin_account.created', resourceType: 'ADMIN_USER', metadata: { role: 'SUPER_ADMIN' } })
    expect(JSON.stringify(event)).not.toMatch(/new\.super|Strong-|password|hash/i)
  })

  it('rejects anonymous, ADMIN, untrusted-origin, invalid, duplicate, and concurrent account creation attempts', async () => {
    const input = { name: 'Created Admin', email: 'created@example.invalid', password: 'StrongPassword123', role: 'ADMIN' }
    expect((await app.request('/api/v1/admin/users', {
      method: 'POST', headers: { Origin: ORIGIN, 'Content-Type': 'application/json' }, body: JSON.stringify(input),
    })).status).toBe(401)
    expect((await request('/api/v1/admin/users', 'admin', 'POST', input)).status).toBe(403)
    const csrf = await app.request('/api/v1/admin/users', {
      method: 'POST',
      headers: { Origin: 'https://untrusted.example', 'Content-Type': 'application/json', Cookie: `${ACCESS_COOKIE_NAME}=${superOneToken}` },
      body: JSON.stringify(input),
    })
    expect(csrf.status).toBe(403)
    for (const body of [
      { ...input, password: 'weak' },
      { ...input, role: 'OWNER' },
      { ...input, isActive: false },
    ]) expect((await request('/api/v1/admin/users', 'super1', 'POST', body)).status).toBe(400)

    expect((await request('/api/v1/admin/users', 'super1', 'POST', input)).status).toBe(201)
    expect((await request('/api/v1/admin/users', 'super1', 'POST', { ...input, email: 'CREATED@EXAMPLE.INVALID' })).status).toBe(409)
    const concurrent = await Promise.all([
      request('/api/v1/admin/users', 'super1', 'POST', { ...input, email: 'concurrent@example.invalid' }),
      request('/api/v1/admin/users', 'super2', 'POST', { ...input, email: 'CONCURRENT@example.invalid' }),
    ])
    expect(concurrent.map(({ status }) => status).sort()).toEqual([201, 409])
    expect(authRepository.getUsers().filter(({ email }) => email === 'concurrent@example.invalid')).toHaveLength(1)
  })

  it('rolls back a new account when its audit write fails', async () => {
    const errorLog = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    audit.failNextWrite = true
    const response = await request('/api/v1/admin/users', 'super1', 'POST', {
      name: 'Rollback Admin', email: 'rollback@example.invalid', password: 'StrongPassword123', role: 'ADMIN',
    })
    expect(response.status).toBe(500)
    expect(authRepository.getUsers().some(({ email }) => email === 'rollback@example.invalid')).toBe(false)
    expect(audit.events).toHaveLength(0)
    expect(JSON.stringify(errorLog.mock.calls)).not.toContain('Simulated audit write failure')
    errorLog.mockRestore()
  })

  it('changes roles and immediately uses the authoritative database role', async () => {
    const promoted = await request(
      `/api/v1/admin/users/${TARGET_ID}`,
      'super1',
      'PATCH',
      { role: 'SUPER_ADMIN' },
    )
    expect(promoted.status).toBe(200)
    await expect(promoted.json()).resolves.toMatchObject({
      data: { id: TARGET_ID, role: 'SUPER_ADMIN', isActive: true },
    })

    const staleTokenRequest = await request('/api/v1/admin/users', 'target')
    expect(staleTokenRequest.status).toBe(200)
    expect(audit.events).toEqual(expect.arrayContaining([
      expect.objectContaining({
        actorAdminId: SUPER_ONE_ID,
        action: 'admin_account.role_changed',
        resourceType: 'ADMIN_USER',
        resourceId: TARGET_ID,
        metadata: { fromRole: 'ADMIN', toRole: 'SUPER_ADMIN' },
      }),
    ]))

    const invalid = await request(
      `/api/v1/admin/users/${TARGET_ID}`,
      'super1',
      'PATCH',
      { role: 'OWNER' },
    )
    expect(invalid.status).toBe(400)
    const multiple = await request(
      `/api/v1/admin/users/${TARGET_ID}`,
      'super1',
      'PATCH',
      { role: 'ADMIN', isActive: false },
    )
    expect(multiple.status).toBe(400)
  })

  it('lets a SUPER_ADMIN update a different administrator name and email without exposing sensitive data', async () => {
    const updated = await request(
      `/api/v1/admin/users/${TARGET_ID}`,
      'super1',
      'PATCH',
      { name: '  Updated   Target  ', email: 'TARGET.UPDATED@Example.Invalid' },
    )
    expect(updated.status).toBe(200)
    await expect(updated.json()).resolves.toEqual({
      success: true,
      data: {
        id: TARGET_ID,
        name: 'Updated Target',
        email: 'target.updated@example.invalid',
        role: 'ADMIN',
        isActive: true,
      },
    })
    expect(await authRepository.findAdminById(TARGET_ID)).toMatchObject({
      name: 'Updated Target',
      email: 'target.updated@example.invalid',
      role: 'ADMIN',
      isActive: true,
    })
    const event = audit.events.at(-1)
    expect(event).toMatchObject({
      actorAdminId: SUPER_ONE_ID,
      action: 'admin_account.identity_updated',
      resourceType: 'ADMIN_USER',
      resourceId: TARGET_ID,
      metadata: { changedFields: ['name', 'email'] },
    })
    expect(JSON.stringify(event)).not.toContain('target.updated@example.invalid')
    expect(JSON.stringify(event)).not.toMatch(/password|token|hash|session/i)
  })

  it('rejects identity changes from anonymous or ADMIN callers and rejects forbidden or invalid fields', async () => {
    expect((await app.request(`/api/v1/admin/users/${TARGET_ID}`, {
      method: 'PATCH',
      headers: { Origin: ORIGIN, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Anonymous' }),
    })).status).toBe(401)
    expect((await request(
      `/api/v1/admin/users/${TARGET_ID}`,
      'admin',
      'PATCH',
      { name: 'Regular Admin Attempt' },
    )).status).toBe(403)

    for (const body of [
      {},
      { name: '' },
      { email: 'not-an-email' },
      { password: 'NeverAcceptedPassword123' },
      { authVersion: 99 },
      { name: 'Attempt', role: 'SUPER_ADMIN' },
      { email: 'attempt@example.invalid', isActive: false },
    ]) {
      expect((await request(
        `/api/v1/admin/users/${TARGET_ID}`,
        'super1',
        'PATCH',
        body,
      )).status).toBe(400)
    }
  })

  it('rejects duplicate emails and serializes concurrent identity updates', async () => {
    const duplicate = await request(
      `/api/v1/admin/users/${TARGET_ID}`,
      'super1',
      'PATCH',
      { email: 'REGULAR-ADMIN@example.invalid' },
    )
    expect(duplicate.status).toBe(409)
    await expect(duplicate.json()).resolves.toMatchObject({
      error: { code: 'ADMIN_EMAIL_ALREADY_EXISTS' },
    })

    const sharedEmail = 'shared@example.invalid'
    const responses = await Promise.all([
      request(`/api/v1/admin/users/${TARGET_ID}`, 'super1', 'PATCH', { email: sharedEmail }),
      request(`/api/v1/admin/users/${ADMIN_ID}`, 'super2', 'PATCH', { email: sharedEmail }),
    ])
    expect(responses.map(({ status }) => status).sort()).toEqual([200, 409])
    expect(authRepository.getUsers().filter(
      (user) => user.email === sharedEmail,
    )).toHaveLength(1)
  })

  it('deactivates and reactivates accounts, revokes refresh sessions, and rejects existing access cookies', async () => {
    const refreshToken = 'target-existing-refresh-session'
    authRepository.seedSession({
      userId: TARGET_ID,
      tokenHash: hashRefreshToken(refreshToken),
      expiresAt: new Date(FIXED_NOW.getTime() + 60_000),
    })

    const deactivated = await request(
      `/api/v1/admin/users/${TARGET_ID}`,
      'super1',
      'PATCH',
      { isActive: false },
    )
    expect(deactivated.status).toBe(200)
    expect(authRepository.getActiveSessionCount(TARGET_ID)).toBe(0)
    expect((await request('/api/v1/admin/users', 'target')).status).toBe(401)

    const refresh = await app.request('/api/v1/auth/refresh', {
      method: 'POST',
      headers: {
        Origin: ORIGIN,
        Cookie: `${REFRESH_COOKIE_NAME}=${refreshToken}`,
      },
    })
    expect(refresh.status).toBe(401)
    expect(audit.events.at(-1)).toMatchObject({
      action: 'admin_account.deactivated',
      actorAdminId: SUPER_ONE_ID,
      resourceId: TARGET_ID,
      metadata: { fromActive: true, toActive: false },
    })

    const reactivated = await request(
      `/api/v1/admin/users/${TARGET_ID}`,
      'super1',
      'PATCH',
      { isActive: true },
    )
    expect(reactivated.status).toBe(200)
    // Deactivation increments the security version, so reactivation cannot
    // resurrect an access JWT issued before the deactivation.
    expect((await request('/api/v1/admin/users', 'target')).status).toBe(401)
  })

  it('prevents unsafe self changes and preserves an active SUPER_ADMIN under concurrent requests', async () => {
    const selfDeactivate = await request(
      `/api/v1/admin/users/${SUPER_ONE_ID}`,
      'super1',
      'PATCH',
      { isActive: false },
    )
    expect(selfDeactivate.status).toBe(409)
    await expect(selfDeactivate.json()).resolves.toMatchObject({
      error: { code: 'SELF_DEACTIVATION_FORBIDDEN' },
    })

    const selfDemote = await request(
      `/api/v1/admin/users/${SUPER_ONE_ID}`,
      'super1',
      'PATCH',
      { role: 'ADMIN' },
    )
    expect(selfDemote.status).toBe(409)
    await expect(selfDemote.json()).resolves.toMatchObject({
      error: { code: 'SELF_DEMOTION_FORBIDDEN' },
    })

    const responses = await Promise.all([
      request(
        `/api/v1/admin/users/${SUPER_TWO_ID}`,
        'super1',
        'PATCH',
        { isActive: false },
      ),
      request(
        `/api/v1/admin/users/${SUPER_ONE_ID}`,
        'super2',
        'PATCH',
        { isActive: false },
      ),
    ])
    const statuses = responses.map(({ status }) => status)
    expect(statuses.filter((status) => status === 200)).toHaveLength(1)
    expect(statuses.filter((status) => status === 401 || status === 403)).toHaveLength(1)
    const activeSupers = authRepository.getUsers().filter(
      (user) => user.role === 'SUPER_ADMIN' && user.isActive,
    )
    expect(activeSupers).toHaveLength(1)
  })

  it('rolls back account changes and session revocation when audit persistence fails', async () => {
    const errorLog = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    authRepository.seedSession({
      userId: TARGET_ID,
      tokenHash: 'existing-session-hash',
      expiresAt: new Date(FIXED_NOW.getTime() + 60_000),
    })
    audit.failNextWrite = true

    const failed = await request(
      `/api/v1/admin/users/${TARGET_ID}`,
      'super1',
      'PATCH',
      { isActive: false },
    )
    expect(failed.status).toBe(500)
    expect((await authRepository.findAdminById(TARGET_ID))?.isActive).toBe(true)
    expect(authRepository.getActiveSessionCount(TARGET_ID)).toBe(1)
    expect(audit.events).toHaveLength(0)
    expect(JSON.stringify(errorLog.mock.calls)).not.toContain('Simulated audit write failure')
  })

  it('rolls back an identity update when its audit entry cannot be persisted', async () => {
    const errorLog = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    audit.failNextWrite = true
    const failed = await request(
      `/api/v1/admin/users/${TARGET_ID}`,
      'super1',
      'PATCH',
      { name: 'Should Not Persist', email: 'should-not-persist@example.invalid' },
    )
    expect(failed.status).toBe(500)
    expect(await authRepository.findAdminById(TARGET_ID)).toMatchObject({
      name: 'Target Admin',
      email: 'target-admin@example.invalid',
    })
    expect(audit.events).toHaveLength(0)
    expect(JSON.stringify(errorLog.mock.calls)).not.toContain('Simulated audit write failure')
  })

  it('returns safe empty public settings and validates SUPER_ADMIN updates', async () => {
    const empty = await app.request('/api/v1/site-settings', {
      headers: { Origin: PUBLIC_ORIGIN },
    })
    expect(empty.status).toBe(200)
    expect(empty.headers.get('access-control-allow-origin')).toBe(PUBLIC_ORIGIN)
    await expect(empty.json()).resolves.toMatchObject({
      success: true,
      data: { academyNameAr: null, contactEmail: null, updatedAt: null },
    })

    expect((await app.request('/api/v1/admin/site-settings')).status).toBe(401)
    expect((await request('/api/v1/admin/site-settings', 'admin')).status).toBe(403)
    await expect((await request('/api/v1/admin/site-settings', 'super1')).json()).resolves.toMatchObject({
      success: true,
      data: { academyNameAr: null, contactEmail: null, updatedAt: null },
    })

    expect((await request(
      '/api/v1/admin/site-settings',
      'admin',
      'PATCH',
      { academyNameAr: 'أكاديمية طريق' },
    )).status).toBe(403)

    for (const invalidBody of [
      {},
      { apiKey: 'must-not-be-accepted' },
      { facebookUrl: 'https://example.com/not-facebook' },
      { instagramUrl: 'http://instagram.com/insecure' },
      { contactEmail: 'not-an-email' },
    ]) {
      const invalid = await request(
        '/api/v1/admin/site-settings',
        'super1',
        'PATCH',
        invalidBody,
      )
      expect(invalid.status).toBe(400)
    }

    const updated = await request(
      '/api/v1/admin/site-settings',
      'super1',
      'PATCH',
      {
        academyNameAr: 'أكاديمية طريق',
        contactEmail: 'CONTACT@example.invalid',
        contactPhone: '+963 900 000 000',
        whatsappPhone: '+963900000000',
        facebookUrl: 'https://www.facebook.com/tareeqacademy',
      },
    )
    expect(updated.status).toBe(200)
    await expect(updated.json()).resolves.toMatchObject({
      data: {
        academyNameAr: 'أكاديمية طريق',
        contactEmail: 'contact@example.invalid',
        whatsappPhone: '+963900000000',
        updatedAt: FIXED_NOW.toISOString(),
      },
    })

    const publicSettings = await app.request('/api/v1/site-settings')
    await expect(publicSettings.json()).resolves.toMatchObject({
      data: {
        academyNameAr: 'أكاديمية طريق',
        contactEmail: 'contact@example.invalid',
        whatsappPhone: '+963900000000',
      },
    })
    const event = audit.events.at(-1)
    expect(event).toMatchObject({
      actorAdminId: SUPER_ONE_ID,
      action: 'site_settings.updated',
      resourceType: 'SITE_SETTINGS',
      metadata: {
        changedFields: [
          'academyNameAr',
          'contactEmail',
          'contactPhone',
          'facebookUrl',
          'whatsappPhone',
        ],
      },
    })
    expect(JSON.stringify(event)).not.toContain('CONTACT@example.invalid')
    expect(JSON.stringify(event)).not.toContain('+963')
  })

  it('rolls back site settings when audit persistence fails', async () => {
    const errorLog = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    audit.failNextWrite = true
    const failed = await request(
      '/api/v1/admin/site-settings',
      'super1',
      'PATCH',
      { academyNameEn: 'Tareeq Academy' },
    )
    expect(failed.status).toBe(500)
    const current = await app.request('/api/v1/site-settings')
    await expect(current.json()).resolves.toMatchObject({
      data: { academyNameEn: null, updatedAt: null },
    })
    expect(audit.events).toHaveLength(0)
    expect(JSON.stringify(errorLog.mock.calls)).not.toContain('Simulated audit write failure')
  })

  it('documents account creation without deletion APIs', async () => {
    const response = await app.request('/openapi.json')
    const document = await response.json() as {
      paths: Record<string, Record<string, {
        security?: Array<Record<string, unknown>>
      }>>
    }
    expect(document.paths['/api/v1/admin/users']?.get?.security).toEqual([{ accessCookie: [] }])
    expect(document.paths['/api/v1/admin/users']?.post?.security).toEqual([{ accessCookie: [] }])
    expect(document.paths['/api/v1/admin/users/{id}']?.patch?.security).toEqual([{ accessCookie: [] }])
    expect(document.paths['/api/v1/site-settings']?.get?.security).toBeUndefined()
    expect(document.paths['/api/v1/admin/site-settings']?.get?.security).toEqual([{ accessCookie: [] }])
    expect(document.paths['/api/v1/admin/site-settings']?.patch?.security).toEqual([{ accessCookie: [] }])
    expect(document.paths['/api/v1/admin/users/{id}']?.delete).toBeUndefined()
    expect(document.paths['/api/v1/admin/site-settings']?.delete).toBeUndefined()
  })
})
