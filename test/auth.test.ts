import { SignJWT } from 'jose'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { Hono } from 'hono'

import { createApp } from '../src/app.js'
import {
  ACCESS_COOKIE_NAME,
  ACCESS_TOKEN_AUDIENCE,
  ACCESS_TOKEN_ISSUER,
  REFRESH_COOKIE_NAME,
} from '../src/auth/constants.js'
import { hashPassword, hashRefreshToken, signAccessToken } from '../src/auth/crypto.js'
import { requireAuthentication, requireRole } from '../src/auth/middleware.js'
import type { AuthRuntime } from '../src/auth/runtime.js'
import { AuthService } from '../src/auth/service.js'
import type { PasswordRecoveryEmail } from '../src/auth/recovery-email.js'
import type { AuthEnv } from '../src/auth/types.js'
import type { AuthConfig } from '../src/config/env.js'
import { InMemoryAuthRepository } from './helpers/in-memory-auth-repository.js'

const ORIGIN = 'https://admin.tareeq-academy.com'
const PUBLIC_ORIGIN = 'https://tareeq-academy.com'
const JWT_SECRET = 'test-only-secret-that-is-at-least-thirty-two-characters-long'
const USER_ID = 'a4a2ec6a-c2e0-48ca-99e4-d11353120b20'
const SUPER_USER_ID = '11111111-1111-4111-8111-111111111111'
const CURRENT_PASSWORD = 'CurrentPassword123'
const NEW_PASSWORD = 'ChangedPassword456'

const config: AuthConfig = {
  databaseUrl: 'postgresql://unused:unused@localhost:5432/unused',
  jwtSecret: JWT_SECRET,
  allowedOrigins: [ORIGIN],
  publicAllowedOrigins: [PUBLIC_ORIGIN],
  isProduction: false,
}

const publicUser = {
  id: USER_ID,
  name: 'Admin User',
  email: 'admin@example.com',
  role: 'ADMIN' as const,
}

const getSetCookies = (response: Response) => response.headers.getSetCookie()

const getCookieValue = (cookies: string[], name: string) => {
  const cookie = cookies.find((value) => value.startsWith(`${name}=`))
  return cookie?.slice(name.length + 1).split(';', 1)[0]
}

const cookieHeader = (...values: Array<[string, string | undefined]>) =>
  values
    .filter((value): value is [string, string] => typeof value[1] === 'string')
    .map(([name, value]) => `${name}=${value}`)
    .join('; ')

const jsonRequest = (body: unknown, cookie?: string) => ({
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
    Origin: ORIGIN,
    ...(cookie ? { Cookie: cookie } : {}),
  },
  body: JSON.stringify(body),
})

describe('administrative authentication', () => {
  let passwordHash: string
  let repository: InMemoryAuthRepository
  let service: AuthService
  let runtime: AuthRuntime
  let app: ReturnType<typeof createApp>
  let superAccessToken: string
  let recoveryEmails: PasswordRecoveryEmail[]
  let recoveryDeliveryFails: boolean

  beforeAll(async () => {
    passwordHash = await hashPassword(CURRENT_PASSWORD)
  })

  beforeEach(() => {
    repository = new InMemoryAuthRepository()
    repository.addUser({
      ...publicUser,
      passwordHash,
      isActive: true,
    })
    repository.addUser({
      id: SUPER_USER_ID,
      name: 'Super Admin',
      email: 'super@example.com',
      passwordHash,
      role: 'SUPER_ADMIN',
      isActive: true,
    })
    recoveryEmails = []
    recoveryDeliveryFails = false
    service = new AuthService(repository, JWT_SECRET, JWT_SECRET, {
      available: true,
      async sendPasswordRecovery(email) {
        if (recoveryDeliveryFails) throw new Error('simulated provider failure')
        recoveryEmails.push(email)
      },
    })
    runtime = {
      getConfig: () => config,
      getService: () => service,
    }
    app = createApp({ authRuntime: runtime })
  })

  beforeEach(async () => {
    superAccessToken = await signAccessToken({ id: SUPER_USER_ID, role: 'SUPER_ADMIN' }, JWT_SECRET)
  })

  const login = async (email = '  ADMIN@EXAMPLE.COM  ', password = CURRENT_PASSWORD) =>
    app.request('/api/v1/auth/login', jsonRequest({ email, password }))

  it('logs in with a normalized email and sets HttpOnly credentials without exposing secrets', async () => {
    const response = await login()
    const body = await response.json()
    const cookies = getSetCookies(response)
    const accessToken = getCookieValue(cookies, ACCESS_COOKIE_NAME)
    const refreshToken = getCookieValue(cookies, REFRESH_COOKIE_NAME)

    expect(response.status).toBe(200)
    expect(body).toEqual({ success: true, data: { user: publicUser } })
    expect(JSON.stringify(body)).not.toMatch(/password|token|hash/i)
    expect(accessToken).toBeTruthy()
    expect(refreshToken).toBeTruthy()
    const accessCookie = cookies.find((cookie) => cookie.startsWith('tareeq_access='))!
    const refreshCookie = cookies.find((cookie) => cookie.startsWith('tareeq_refresh='))!
    expect(accessCookie).toMatch(/; Max-Age=900;/i)
    expect(accessCookie).toMatch(/; Path=\/api\/v1;/i)
    expect(accessCookie).toMatch(/; HttpOnly;/i)
    expect(accessCookie).toMatch(/; SameSite=Lax$/i)
    expect(refreshCookie).toMatch(/; Max-Age=604800;/i)
    expect(refreshCookie).toMatch(/; Path=\/api\/v1\/auth;/i)
    expect(refreshCookie).toMatch(/; HttpOnly;/i)
    expect(refreshCookie).toMatch(/; SameSite=Lax$/i)
    await expect(service.verifyAccessToken(accessToken!)).resolves.toEqual({
      userId: USER_ID,
      role: 'ADMIN',
      authVersion: 0,
    })
    expect(repository.getActiveSessionCount(USER_ID)).toBe(1)
  })

  it('returns the same safe failure for unknown credentials, wrong passwords, and inactive users', async () => {
    const unknown = await login('unknown@example.com')
    const incorrect = await login('admin@example.com', 'wrong-password')
    repository.setUserActive(USER_ID, false)
    const inactive = await login()

    for (const response of [unknown, incorrect, inactive]) {
      expect(response.status).toBe(401)
      await expect(response.json()).resolves.toEqual({
        success: false,
        error: {
          code: 'INVALID_CREDENTIALS',
          message: 'Invalid email or password.',
          details: {},
        },
      })
    }
  })

  it('validates login and strong-password request bodies', async () => {
    const invalidLogin = await app.request(
      '/api/v1/auth/login',
      jsonRequest({ email: 'not-an-email', password: '' }),
    )
    expect(invalidLogin.status).toBe(400)

    const loginResponse = await login()
    const accessToken = getCookieValue(getSetCookies(loginResponse), ACCESS_COOKIE_NAME)
    const weakPassword = await app.request(
      '/api/v1/auth/change-password',
      jsonRequest(
        { currentPassword: CURRENT_PASSWORD, newPassword: 'weak' },
        cookieHeader([ACCESS_COOKIE_NAME, accessToken]),
      ),
    )
    expect(weakPassword.status).toBe(400)

    const missingContentType = await app.request('/api/v1/auth/login', {
      method: 'POST',
      headers: { Origin: ORIGIN },
      body: JSON.stringify({ email: 'admin@example.com', password: CURRENT_PASSWORD }),
    })
    expect(missingContentType.status).toBe(415)
    await expect(missingContentType.json()).resolves.toMatchObject({
      success: false,
      error: { code: 'UNSUPPORTED_MEDIA_TYPE' },
    })
  })

  it('returns the current active administrator and rejects missing or expired access tokens', async () => {
    const loginResponse = await login()
    const accessToken = getCookieValue(getSetCookies(loginResponse), ACCESS_COOKIE_NAME)
    const current = await app.request('/api/v1/auth/me', {
      headers: { Cookie: cookieHeader([ACCESS_COOKIE_NAME, accessToken]) },
    })
    expect(current.status).toBe(200)
    await expect(current.json()).resolves.toEqual({
      success: true,
      data: { user: publicUser },
    })

    const missing = await app.request('/api/v1/auth/me')
    expect(missing.status).toBe(401)

    const now = Math.floor(Date.now() / 1000)
    const expired = await new SignJWT({ role: 'ADMIN' })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(USER_ID)
      .setIssuer(ACCESS_TOKEN_ISSUER)
      .setAudience(ACCESS_TOKEN_AUDIENCE)
      .setIssuedAt(now - 1000)
      .setExpirationTime(now - 1)
      .sign(new TextEncoder().encode(JWT_SECRET))
    const expiredResponse = await app.request('/api/v1/auth/me', {
      headers: { Cookie: cookieHeader([ACCESS_COOKIE_NAME, expired]) },
    })
    expect(expiredResponse.status).toBe(401)
  })

  it('updates only the authenticated active administrator name and returns a safe profile', async () => {
    const loginResponse = await login()
    const accessToken = getCookieValue(getSetCookies(loginResponse), ACCESS_COOKIE_NAME)
    const refreshToken = getCookieValue(getSetCookies(loginResponse), REFRESH_COOKIE_NAME)
    const patch = async (body: unknown, token: string | null = accessToken ?? null) => app.request('/api/v1/auth/me', {
      method: 'PATCH',
      headers: {
        Origin: ORIGIN,
        'Content-Type': 'application/json',
        ...(token ? { Cookie: cookieHeader([ACCESS_COOKIE_NAME, token]) } : {}),
      },
      body: JSON.stringify(body),
    })

    expect((await patch({ name: '  Updated   Admin  ' })).status).toBe(200)
    await expect((await patch({ name: 'Super Admin Updated' }, superAccessToken)).json()).resolves.toEqual({
      success: true,
      data: { user: { id: SUPER_USER_ID, name: 'Super Admin Updated', email: 'super@example.com', role: 'SUPER_ADMIN' } },
    })
    await expect((await app.request('/api/v1/auth/me', {
      headers: { Cookie: cookieHeader([ACCESS_COOKIE_NAME, accessToken]) },
    })).json()).resolves.toEqual({
      success: true,
      data: { user: { ...publicUser, name: 'Updated Admin' } },
    })

    for (const body of [{}, { name: '' }, { name: 'Admin', role: 'SUPER_ADMIN' }, { name: 'Admin', email: 'other@example.com' }]) {
      expect((await patch(body)).status).toBe(400)
    }
    expect((await patch({ name: 'Anonymous' }, null)).status).toBe(401)
    expect((await repository.findAdminById(USER_ID))?.name).toBe('Updated Admin')
    expect((await repository.findAdminById(USER_ID))?.email).toBe(publicUser.email)
    expect((await repository.findAdminById(USER_ID))?.authVersion).toBe(0)
    expect(repository.getActiveSessionCount(USER_ID)).toBe(1)
    expect((await app.request('/api/v1/auth/refresh', {
      method: 'POST',
      headers: {
        Origin: ORIGIN,
        Cookie: cookieHeader([REFRESH_COOKIE_NAME, refreshToken]),
      },
    })).status).toBe(200)

    repository.setUserActive(USER_ID, false)
    expect((await patch({ name: 'Inactive Admin' })).status).toBe(401)
    expect((await repository.findAdminById(USER_ID))?.name).toBe('Updated Admin')
  })

  it('rotates refresh credentials and rejects reuse of the consumed credential', async () => {
    const loginResponse = await login()
    const original = getCookieValue(getSetCookies(loginResponse), REFRESH_COOKIE_NAME)!
    const refreshed = await app.request('/api/v1/auth/refresh', {
      method: 'POST',
      headers: {
        Origin: ORIGIN,
        Cookie: cookieHeader([REFRESH_COOKIE_NAME, original]),
      },
    })
    const replacement = getCookieValue(getSetCookies(refreshed), REFRESH_COOKIE_NAME)

    expect(refreshed.status).toBe(200)
    expect(replacement).toBeTruthy()
    expect(replacement).not.toBe(original)
    expect(repository.getSession(hashRefreshToken(original))?.revokedAt).toBeInstanceOf(Date)
    expect(repository.getActiveSessionCount(USER_ID)).toBe(1)

    const replay = await app.request('/api/v1/auth/refresh', {
      method: 'POST',
      headers: {
        Origin: ORIGIN,
        Cookie: cookieHeader([REFRESH_COOKIE_NAME, original]),
      },
    })
    expect(replay.status).toBe(401)
  })

  it('allows only one concurrent refresh to consume a session', async () => {
    const loginResponse = await login()
    const original = getCookieValue(getSetCookies(loginResponse), REFRESH_COOKIE_NAME)!
    const request = () =>
      app.request('/api/v1/auth/refresh', {
        method: 'POST',
        headers: {
          Origin: ORIGIN,
          Cookie: cookieHeader([REFRESH_COOKIE_NAME, original]),
        },
      })
    const responses = await Promise.all([request(), request()])

    expect(responses.map((response) => response.status).sort()).toEqual([200, 401])
    expect(repository.getActiveSessionCount(USER_ID)).toBe(1)
  })

  it('rejects missing, invalid, expired, and inactive-account refresh sessions', async () => {
    const missing = await app.request('/api/v1/auth/refresh', {
      method: 'POST',
      headers: { Origin: ORIGIN },
    })
    const invalid = await app.request('/api/v1/auth/refresh', {
      method: 'POST',
      headers: {
        Origin: ORIGIN,
        Cookie: cookieHeader([REFRESH_COOKIE_NAME, 'invalid-token']),
      },
    })

    const expiredToken = 'expired-refresh-token'
    repository.seedSession({
      userId: USER_ID,
      tokenHash: hashRefreshToken(expiredToken),
      expiresAt: new Date(Date.now() - 1000),
    })
    const expired = await app.request('/api/v1/auth/refresh', {
      method: 'POST',
      headers: {
        Origin: ORIGIN,
        Cookie: cookieHeader([REFRESH_COOKIE_NAME, expiredToken]),
      },
    })

    const loginResponse = await login()
    const activeToken = getCookieValue(getSetCookies(loginResponse), REFRESH_COOKIE_NAME)
    repository.setUserActive(USER_ID, false)
    const inactive = await app.request('/api/v1/auth/refresh', {
      method: 'POST',
      headers: {
        Origin: ORIGIN,
        Cookie: cookieHeader([REFRESH_COOKIE_NAME, activeToken]),
      },
    })

    for (const response of [missing, invalid, expired, inactive]) {
      expect(response.status).toBe(401)
    }
  })

  it('logs out through the refresh session even without a valid access token', async () => {
    const loginResponse = await login()
    const refreshToken = getCookieValue(getSetCookies(loginResponse), REFRESH_COOKIE_NAME)!
    const response = await app.request('/api/v1/auth/logout', {
      method: 'POST',
      headers: {
        Origin: ORIGIN,
        Cookie: cookieHeader(
          [ACCESS_COOKIE_NAME, 'expired-or-invalid'],
          [REFRESH_COOKIE_NAME, refreshToken],
        ),
      },
    })

    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toEqual({ success: true, data: {} })
    expect(repository.getSession(hashRefreshToken(refreshToken))?.revokedAt).toBeInstanceOf(Date)
    expect(getSetCookies(response)).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/^tareeq_access=;.*Max-Age=0.*Path=\/api\/v1/i),
        expect.stringMatching(/^tareeq_refresh=;.*Max-Age=0.*Path=\/api\/v1\/auth/i),
      ]),
    )

    const alreadyLoggedOut = await app.request('/api/v1/auth/logout', {
      method: 'POST',
      headers: { Origin: ORIGIN },
    })
    expect(alreadyLoggedOut.status).toBe(200)
  })

  it('changes the password, revokes all refresh sessions, clears cookies, and requires a fresh login', async () => {
    const firstLogin = await login()
    const firstCookies = getSetCookies(firstLogin)
    const accessToken = getCookieValue(firstCookies, ACCESS_COOKIE_NAME)
    const refreshToken = getCookieValue(firstCookies, REFRESH_COOKIE_NAME)!
    await login()
    expect(repository.getActiveSessionCount(USER_ID)).toBe(2)

    const changed = await app.request(
      '/api/v1/auth/change-password',
      jsonRequest(
        { currentPassword: CURRENT_PASSWORD, newPassword: NEW_PASSWORD },
        cookieHeader([ACCESS_COOKIE_NAME, accessToken]),
      ),
    )

    expect(changed.status).toBe(200)
    expect(repository.getActiveSessionCount(USER_ID)).toBe(0)
    expect((await repository.findAdminById(USER_ID))?.authVersion).toBe(1)
    expect(getSetCookies(changed)).toHaveLength(2)

    const staleAccess = await app.request('/api/v1/auth/me', {
      headers: { Cookie: cookieHeader([ACCESS_COOKIE_NAME, accessToken]) },
    })
    expect(staleAccess.status).toBe(401)

    const revokedRefresh = await app.request('/api/v1/auth/refresh', {
      method: 'POST',
      headers: {
        Origin: ORIGIN,
        Cookie: cookieHeader([REFRESH_COOKIE_NAME, refreshToken]),
      },
    })
    expect(revokedRefresh.status).toBe(401)
    expect((await login()).status).toBe(401)
    expect((await login('admin@example.com', NEW_PASSWORD)).status).toBe(200)
  })

  it('accepts a signed legacy JWT only at security version zero and rejects malformed version claims', async () => {
    const legacy = await signAccessToken({ id: USER_ID, role: 'ADMIN' }, JWT_SECRET)
    expect((await app.request('/api/v1/auth/me', {
      headers: { Cookie: cookieHeader([ACCESS_COOKIE_NAME, legacy]) },
    })).status).toBe(200)

    const malformed = await new SignJWT({ role: 'ADMIN', authVersion: 'zero' })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(USER_ID)
      .setIssuer(ACCESS_TOKEN_ISSUER)
      .setAudience(ACCESS_TOKEN_AUDIENCE)
      .setIssuedAt()
      .setExpirationTime('900s')
      .sign(new TextEncoder().encode(JWT_SECRET))
    expect((await app.request('/api/v1/auth/me', {
      headers: { Cookie: cookieHeader([ACCESS_COOKIE_NAME, malformed]) },
    })).status).toBe(401)

    const loginResponse = await login()
    const accessToken = getCookieValue(getSetCookies(loginResponse), ACCESS_COOKIE_NAME)
    expect((await app.request(
      '/api/v1/auth/change-password',
      jsonRequest(
        { currentPassword: CURRENT_PASSWORD, newPassword: NEW_PASSWORD },
        cookieHeader([ACCESS_COOKIE_NAME, accessToken]),
      ),
    )).status).toBe(200)
    expect((await app.request('/api/v1/auth/me', {
      headers: { Cookie: cookieHeader([ACCESS_COOKIE_NAME, legacy]) },
    })).status).toBe(401)
  })

  it('allows one concurrent password change and leaves no valid old credential', async () => {
    const loginResponse = await login()
    const accessToken = getCookieValue(getSetCookies(loginResponse), ACCESS_COOKIE_NAME)
    const change = (password: string) => app.request(
      '/api/v1/auth/change-password',
      jsonRequest(
        { currentPassword: CURRENT_PASSWORD, newPassword: password },
        cookieHeader([ACCESS_COOKIE_NAME, accessToken]),
      ),
    )

    const [first, second] = await Promise.all([
      change('ConcurrentPassword456'),
      change('OtherConcurrentPassword789'),
    ])
    expect([first.status, second.status].sort()).toEqual([200, 401])
    expect((await app.request('/api/v1/auth/me', {
      headers: { Cookie: cookieHeader([ACCESS_COOKIE_NAME, accessToken]) },
    })).status).toBe(401)
    expect(repository.getActiveSessionCount(USER_ID)).toBe(0)
    expect((await repository.findAdminById(USER_ID))?.authVersion).toBe(1)
  })

  it('revokes a refresh credential created while a password change is racing', async () => {
    const loginResponse = await login()
    const accessToken = getCookieValue(getSetCookies(loginResponse), ACCESS_COOKIE_NAME)
    const refreshToken = getCookieValue(getSetCookies(loginResponse), REFRESH_COOKIE_NAME)!
    const changing = app.request(
      '/api/v1/auth/change-password',
      jsonRequest(
        { currentPassword: CURRENT_PASSWORD, newPassword: NEW_PASSWORD },
        cookieHeader([ACCESS_COOKIE_NAME, accessToken]),
      ),
    )
    const refreshing = app.request('/api/v1/auth/refresh', {
      method: 'POST',
      headers: {
        Origin: ORIGIN,
        Cookie: cookieHeader([REFRESH_COOKIE_NAME, refreshToken]),
      },
    })
    const [changed, refreshed] = await Promise.all([changing, refreshing])

    expect(changed.status).toBe(200)
    if (refreshed.status === 200) {
      const replacement = getCookieValue(getSetCookies(refreshed), REFRESH_COOKIE_NAME)!
      expect((await app.request('/api/v1/auth/refresh', {
        method: 'POST',
        headers: { Origin: ORIGIN, Cookie: cookieHeader([REFRESH_COOKIE_NAME, replacement]) },
      })).status).toBe(401)
    } else {
      expect(refreshed.status).toBe(401)
    }
    expect(repository.getActiveSessionCount(USER_ID)).toBe(0)
  })

  it('rejects an incorrect current password without revoking the active session', async () => {
    const loginResponse = await login()
    const cookies = getSetCookies(loginResponse)
    const accessToken = getCookieValue(cookies, ACCESS_COOKIE_NAME)
    const response = await app.request(
      '/api/v1/auth/change-password',
      jsonRequest(
        { currentPassword: 'IncorrectPassword123', newPassword: NEW_PASSWORD },
        cookieHeader([ACCESS_COOKIE_NAME, accessToken]),
      ),
    )

    expect(response.status).toBe(401)
    expect(repository.getActiveSessionCount(USER_ID)).toBe(1)
    expect((await repository.findAdminById(USER_ID))?.authVersion).toBe(0)
  })

  it('keeps credentials intact when the password-revocation transaction fails', async () => {
    const loginResponse = await login()
    const accessToken = getCookieValue(getSetCookies(loginResponse), ACCESS_COOKIE_NAME)
    repository.replacePasswordAndRevokeSessions = async () => {
      throw new Error('simulated transaction failure')
    }

    const response = await app.request(
      '/api/v1/auth/change-password',
      jsonRequest(
        { currentPassword: CURRENT_PASSWORD, newPassword: NEW_PASSWORD },
        cookieHeader([ACCESS_COOKIE_NAME, accessToken]),
      ),
    )
    expect(response.status).toBe(500)
    expect(repository.getActiveSessionCount(USER_ID)).toBe(1)
    expect((await repository.findAdminById(USER_ID))?.authVersion).toBe(0)
    expect((await app.request('/api/v1/auth/me', {
      headers: { Cookie: cookieHeader([ACCESS_COOKIE_NAME, accessToken]) },
    })).status).toBe(200)
  })

  it('provides generic recovery requests, hashes OTPs, and atomically resets credentials after verification', async () => {
    const requestRecovery = (email: string, client = '198.51.100.10') => app.request(
      '/api/v1/auth/password-recovery/request',
      {
        method: 'POST',
        headers: { Origin: ORIGIN, 'Content-Type': 'application/json', 'X-Forwarded-For': client },
        body: JSON.stringify({ email }),
      },
    )
    const known = await requestRecovery('ADMIN@example.com')
    const unknown = await requestRecovery('unknown@example.com', '198.51.100.11')
    expect(known.status).toBe(202)
    expect(unknown.status).toBe(202)
    const knownBody = await known.json() as { data: { message: string; challengeId: string } }
    const unknownBody = await unknown.json() as { data: { message: string; challengeId: string } }
    expect(unknownBody.data.message).toBe(knownBody.data.message)
    expect(knownBody.data.challengeId).toMatch(/^[0-9a-f-]{36}$/i)
    expect(unknownBody.data.challengeId).toMatch(/^[0-9a-f-]{36}$/i)
    expect(unknownBody.data.challengeId).not.toBe(knownBody.data.challengeId)
    expect(recoveryEmails).toHaveLength(1)
    expect(recoveryEmails[0]?.to).toBe('admin@example.com')
    const [challenge] = repository.getPasswordRecoveryChallenges()
    expect(knownBody.data.challengeId).toBe(challenge?.id)
    expect(challenge?.otpHash).not.toContain(recoveryEmails[0]!.otp)
    expect(JSON.stringify(challenge)).not.toContain(recoveryEmails[0]!.otp)

    const loginResponse = await login()
    const accessToken = getCookieValue(getSetCookies(loginResponse), ACCESS_COOKIE_NAME)!
    const refreshToken = getCookieValue(getSetCookies(loginResponse), REFRESH_COOKIE_NAME)!
    const verification = await app.request('/api/v1/auth/password-recovery/verify', jsonRequest({
      challengeId: knownBody.data.challengeId, otp: recoveryEmails[0]!.otp,
    }))
    expect(verification.status).toBe(200)
    const { data } = await verification.json() as { data: { resetAuthorization: string } }
    const reset = await app.request('/api/v1/auth/password-recovery/reset', jsonRequest({
      challengeId: knownBody.data.challengeId,
      resetAuthorization: data.resetAuthorization,
      newPassword: NEW_PASSWORD,
    }))
    expect(reset.status).toBe(200)
    expect((await repository.findAdminById(USER_ID))?.authVersion).toBe(1)
    expect(repository.getActiveSessionCount(USER_ID)).toBe(0)
    expect((await app.request('/api/v1/auth/me', {
      headers: { Cookie: cookieHeader([ACCESS_COOKIE_NAME, accessToken]) },
    })).status).toBe(401)
    expect((await app.request('/api/v1/auth/refresh', {
      method: 'POST', headers: { Origin: ORIGIN, Cookie: cookieHeader([REFRESH_COOKIE_NAME, refreshToken]) },
    })).status).toBe(401)
    expect((await login('admin@example.com', NEW_PASSWORD)).status).toBe(200)
    expect((await app.request('/api/v1/auth/password-recovery/reset', jsonRequest({
      challengeId: knownBody.data.challengeId, resetAuthorization: data.resetAuthorization, newPassword: 'AnotherPassword456',
    }))).status).toBe(400)
    expect((await app.request('/api/v1/auth/password-recovery/verify', jsonRequest({
      challengeId: unknownBody.data.challengeId, otp: '123456',
    }))).status).toBe(400)
  })

  it('rejects invalid, expired, replayed, and excessive recovery-code attempts without leaking a reset authorization', async () => {
    const requestRecovery = async (client: string) => {
      await app.request('/api/v1/auth/password-recovery/request', {
        method: 'POST',
        headers: { Origin: ORIGIN, 'Content-Type': 'application/json', 'X-Forwarded-For': client },
        body: JSON.stringify({ email: 'admin@example.com' }),
      })
      return repository.getPasswordRecoveryChallenges().at(-1)!
    }
    const first = await requestRecovery('198.51.100.12')
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const response = await app.request('/api/v1/auth/password-recovery/verify', jsonRequest({
        challengeId: first.id, otp: '000000',
      }))
      expect(response.status).toBe(400)
      expect(JSON.stringify(await response.json())).not.toMatch(/authorization|otp|token/i)
    }
    expect((await app.request('/api/v1/auth/password-recovery/verify', jsonRequest({
      challengeId: first.id, otp: recoveryEmails[0]!.otp,
    }))).status).toBe(400)

    // A fresh repository avoids the one-minute resend cooldown for this expiry check.
    repository.setPasswordRecoveryChallengeExpiration(first.id, new Date(Date.now() - 1))
    const second = await requestRecovery('198.51.100.13')
    repository.setPasswordRecoveryChallengeExpiration(second.id, new Date(Date.now() - 1))
    expect((await app.request('/api/v1/auth/password-recovery/verify', jsonRequest({
      challengeId: second.id, otp: recoveryEmails.at(-1)!.otp,
    }))).status).toBe(400)
  })

  it('allows only one concurrent recovery reset to consume an authorization', async () => {
    await app.request('/api/v1/auth/password-recovery/request', {
      method: 'POST',
      headers: { Origin: ORIGIN, 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.18' },
      body: JSON.stringify({ email: 'admin@example.com' }),
    })
    const challenge = repository.getPasswordRecoveryChallenges()[0]!
    const verified = await app.request('/api/v1/auth/password-recovery/verify', jsonRequest({
      challengeId: challenge.id,
      otp: recoveryEmails[0]!.otp,
    }))
    const { data } = await verified.json() as { data: { resetAuthorization: string } }
    const reset = () => app.request('/api/v1/auth/password-recovery/reset', jsonRequest({
      challengeId: challenge.id,
      resetAuthorization: data.resetAuthorization,
      newPassword: NEW_PASSWORD,
    }))
    const results = await Promise.all([reset(), reset()])
    expect(results.map(({ status }) => status).sort()).toEqual([200, 400])
    expect((await repository.findAdminById(USER_ID))?.authVersion).toBe(1)
    expect(repository.getActiveSessionCount(USER_ID)).toBe(0)
  })

  it('enforces recovery request rate limits and invalidates outstanding challenges after email change or failed delivery', async () => {
    const recover = (email: string, client: string) => app.request('/api/v1/auth/password-recovery/request', {
      method: 'POST',
      headers: { Origin: ORIGIN, 'Content-Type': 'application/json', 'X-Forwarded-For': client },
      body: JSON.stringify({ email }),
    })
    await recover('admin@example.com', '198.51.100.14')
    const original = repository.getPasswordRecoveryChallenges()[0]!
    expect((await repository.update(
      SUPER_USER_ID,
      USER_ID,
      { email: 'changed-admin@example.com' },
      new Date(),
    )).outcome).toBe('UPDATED')
    expect((await app.request('/api/v1/auth/password-recovery/verify', jsonRequest({
      challengeId: original.id, otp: recoveryEmails[0]!.otp,
    }))).status).toBe(400)

    recoveryDeliveryFails = true
    await recover('changed-admin@example.com', '198.51.100.15')
    expect(repository.getPasswordRecoveryChallenges().at(-1)?.invalidatedAt).toBeInstanceOf(Date)
    recoveryDeliveryFails = false
    for (let attempt = 0; attempt < 3; attempt += 1) {
      await recover('unknown@example.com', '198.51.100.16')
    }
    expect(recoveryEmails).toHaveLength(1)
  })

  it('does not trust browser-supplied forwarded IP headers outside the Vercel proxy boundary', async () => {
    for (let attempt = 0; attempt < 10; attempt += 1) {
      const response = await app.request('/api/v1/auth/password-recovery/request', {
        method: 'POST',
        headers: {
          Origin: ORIGIN,
          'Content-Type': 'application/json',
          'X-Forwarded-For': `198.51.100.${attempt}`,
        },
        body: JSON.stringify({ email: `unknown-${attempt}@example.com` }),
      })
      expect(response.status).toBe(202)
    }

    const response = await app.request('/api/v1/auth/password-recovery/request', {
      method: 'POST',
      headers: {
        Origin: ORIGIN,
        'Content-Type': 'application/json',
        'X-Forwarded-For': '203.0.113.99',
      },
      body: JSON.stringify({ email: 'admin@example.com' }),
    })
    expect(response.status).toBe(202)
    expect(recoveryEmails).toHaveLength(0)
  })

  it('allows only SUPER_ADMIN to initiate another administrator recovery without exposing the recovery secret', async () => {
    const initiate = (token?: string) => app.request(`/api/v1/auth/admin/users/${USER_ID}/password-recovery`, {
      method: 'POST',
      headers: {
        Origin: ORIGIN,
        ...(token ? { Cookie: cookieHeader([ACCESS_COOKIE_NAME, token]) } : {}),
      },
    })
    expect((await initiate()).status).toBe(401)
    const adminAccess = await signAccessToken({ id: USER_ID, role: 'ADMIN' }, JWT_SECRET)
    expect((await initiate(adminAccess)).status).toBe(403)
    const initiated = await initiate(superAccessToken)
    expect(initiated.status).toBe(202)
    expect(JSON.stringify(await initiated.json())).not.toMatch(/otp|authorization|token/i)
    expect(recoveryEmails).toHaveLength(1)
    expect(recoveryEmails[0]?.to).toBe('admin@example.com')
    expect(repository.audit.events.at(-1)).toMatchObject({
      actorAdminId: SUPER_USER_ID,
      action: 'admin_account.password_recovery_initiated',
      resourceType: 'ADMIN_USER',
      resourceId: USER_ID,
      metadata: { delivery: 'requested' },
    })

    // The repository repeats the role/active check while it persists the
    // challenge and audit event, so a stale authenticated request cannot
    // initiate recovery after its actor is deactivated.
    repository.setUserActive(SUPER_USER_ID, false)
    await expect(service.initiatePasswordRecoveryForAdmin(
      SUPER_USER_ID,
      USER_ID,
      'recovery-transactional-authorization-check',
    )).rejects.toMatchObject({ code: 'FORBIDDEN' })
    expect(recoveryEmails).toHaveLength(1)
  })

  it('enforces trusted origins, credentialed CORS, and preflight handling', async () => {
    const allowed = await login()
    expect(allowed.headers.get('access-control-allow-origin')).toBe(ORIGIN)
    expect(allowed.headers.get('access-control-allow-credentials')).toBe('true')

    const actuallyMissing = await app.request('/api/v1/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin@example.com', password: CURRENT_PASSWORD }),
    })
    expect(actuallyMissing.status).toBe(403)

    const disallowed = await app.request('/api/v1/auth/login', {
      ...jsonRequest({ email: 'admin@example.com', password: CURRENT_PASSWORD }),
      headers: {
        'Content-Type': 'application/json',
        Origin: PUBLIC_ORIGIN,
      },
    })
    expect(disallowed.status).toBe(403)
    expect(disallowed.headers.get('access-control-allow-origin')).toBeNull()

    const preflight = await app.request('/api/v1/auth/login', {
      method: 'OPTIONS',
      headers: {
        Origin: ORIGIN,
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'Content-Type',
      },
    })
    expect(preflight.status).toBe(204)
    expect(preflight.headers.get('access-control-allow-origin')).toBe(ORIGIN)
  })

  it('marks both cookies Secure in production without setting a Domain attribute', async () => {
    const productionConfig = { ...config, isProduction: true }
    runtime = { getConfig: () => productionConfig, getService: () => service }
    app = createApp({ authRuntime: runtime })

    const response = await login()
    const cookies = getSetCookies(response)
    expect(cookies).toHaveLength(2)
    for (const cookie of cookies) {
      expect(cookie).toMatch(/; Secure;/i)
      expect(cookie).not.toMatch(/; Domain=/i)
      expect(cookie).toMatch(/; Expires=/i)
    }
  })

  it('enforces current active ADMIN/SUPER_ADMIN roles from the repository', async () => {
    repository.addUser({
      id: SUPER_USER_ID,
      name: 'Super Admin',
      email: 'super-admin@example.invalid',
      passwordHash,
      role: 'SUPER_ADMIN',
      isActive: true,
    })
    const roleApp = new Hono<AuthEnv>()
    roleApp.use('/admin', requireAuthentication(runtime), requireRole('ADMIN', 'SUPER_ADMIN'))
    roleApp.use('/super', requireAuthentication(runtime), requireRole('SUPER_ADMIN'))
    roleApp.get('/admin', (c) => c.json({ role: c.get('authClaims').role }))
    roleApp.get('/super', (c) => c.json({ role: c.get('authClaims').role }))

    const adminToken = await signAccessToken(
      { id: USER_ID, role: 'ADMIN' },
      JWT_SECRET,
    )
    const superToken = await signAccessToken(
      { id: SUPER_USER_ID, role: 'SUPER_ADMIN' },
      JWT_SECRET,
    )
    const withToken = (token: string) => ({
      headers: { Cookie: cookieHeader([ACCESS_COOKIE_NAME, token]) },
    })

    expect((await roleApp.request('/admin')).status).toBe(401)
    expect((await roleApp.request('/admin', withToken(adminToken))).status).toBe(200)
    expect((await roleApp.request('/super', withToken(adminToken))).status).toBe(403)
    expect((await roleApp.request('/super', withToken(superToken))).status).toBe(200)
  })

  it('documents all authentication operations and both cookie security schemes', async () => {
    const response = await app.request('/openapi.json')
    const document = (await response.json()) as {
      paths: Record<string, Record<string, { security?: Array<Record<string, unknown>> }>>
      components: { securitySchemes: Record<string, unknown> }
    }
    expect(document.paths['/api/v1/auth/login']?.post?.security).toBeUndefined()
    expect(document.paths['/api/v1/auth/me']?.get?.security).toEqual([{ accessCookie: [] }])
    expect(document.paths['/api/v1/auth/me']?.patch?.security).toEqual([{ accessCookie: [] }])
    expect(document.paths['/api/v1/auth/refresh']?.post?.security).toEqual([{ refreshCookie: [] }])
    expect(document.paths['/api/v1/auth/logout']?.post?.security).toEqual([{}, { refreshCookie: [] }])
    expect(document.paths['/api/v1/auth/change-password']?.post?.security).toEqual([{ accessCookie: [] }])
    expect(document.paths['/api/v1/auth/password-recovery/request']?.post?.security).toBeUndefined()
    expect(document.paths['/api/v1/auth/admin/users/{id}/password-recovery']?.post?.security).toEqual([{ accessCookie: [] }])

    expect(response.status).toBe(200)
    for (const path of [
      '/api/v1/auth/login',
      '/api/v1/auth/refresh',
      '/api/v1/auth/logout',
      '/api/v1/auth/me',
      '/api/v1/auth/change-password',
      '/api/v1/auth/password-recovery/request',
      '/api/v1/auth/password-recovery/verify',
      '/api/v1/auth/password-recovery/reset',
      '/api/v1/auth/admin/users/{id}/password-recovery',
    ]) {
      expect(document.paths[path]).toBeDefined()
    }
    expect(document.components.securitySchemes.accessCookie).toBeDefined()
    expect(document.components.securitySchemes.refreshCookie).toBeDefined()
  })
})
