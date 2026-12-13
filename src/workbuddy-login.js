/**
 * WorkBuddy browser sign-in: the handshake its own desktop app uses.
 *
 * ## Why the channel can now add an account
 *
 * The channel first shipped with the desktop app's `.info` file as its only
 * credential. That works on a machine that already runs the app, but it gives
 * the channel no "add account" action, and a sealed document on current builds
 * cannot be opened at all. This module adds the browser route the app itself
 * uses, so the channel behaves like the other account channels: press add, sign
 * in in the browser, the account lands in the pool.
 *
 * The handshake is three calls and no client secret:
 *
 *   1. `POST {api}/v2/plugin/auth/state?platform=…` → `{ state, authUrl }`
 *   2. open `authUrl`, the user signs in
 *   3. `GET {api}/v2/plugin/auth/token?state=…` → pending `11217`/`12151`,
 *      success `0` with `accessToken` / `refreshToken` / `expiresIn` / `domain`
 *
 * `GET {api}/v2/plugin/login/account?state=…` names the account; it is best
 * effort, because the token alone is enough to use the channel.
 *
 * ## Two builds, two hosts
 *
 * The China build talks to `copilot.tencent.com` with `codebuddy.cn` as its
 * origin, and signs in at `workbuddy.cn`. The international build is one host,
 * `workbuddy.ai`. A state from one host is not valid on the other, so the realm
 * travels with the pending login.
 *
 * @module src/workbuddy-login
 */

import { accountLabelFor, accountIdFor } from './workbuddy.js'

/** The User-Agent the gateways answer for the plugin login calls. */
const LOGIN_UA = 'CLI/2.63.2 CodeBuddy/2.63.2'

/** Business codes that mean "the user has not finished signing in yet". */
const PENDING_CODES = new Set([11217, 12151])

const REALMS = Object.freeze({
  cn: Object.freeze({
    realm: 'cn',
    api: 'https://copilot.tencent.com',
    origin: 'https://codebuddy.cn',
    platform: 'workbuddy',
    hosts: Object.freeze(['codebuddy.cn', 'workbuddy.cn', 'copilot.tencent.com']),
  }),
  global: Object.freeze({
    realm: 'global',
    // Measured 2026-12-12: the bare host times out from this side, www answers
    // with a state and an auth page on the same host.
    api: 'https://www.workbuddy.ai',
    origin: 'https://www.workbuddy.ai',
    platform: 'workbuddy-ai',
    hosts: Object.freeze(['workbuddy.ai']),
  }),
})

/** Realm ids the sign-in accepts. */
export const WORKBUDDY_LOGIN_REALMS = Object.freeze(Object.keys(REALMS))

/**
 * One realm's endpoints, or the China build for an unknown id.
 *
 * @param {string} realm
 */
export function workbuddyLoginSite(realm) {
  return REALMS[realm] === undefined ? REALMS.cn : REALMS[realm]
}

function loginHeaders(site) {
  return {
    accept: 'application/json, text/plain, */*',
    'content-type': 'application/json',
    origin: site.origin,
    referer: `${site.origin}/`,
    'user-agent': LOGIN_UA,
    'x-no-authorization': 'true',
    'x-no-user-id': 'true',
    'x-no-enterprise-id': 'true',
    'x-no-department-info': 'true',
  }
}

function hostAllowed(host, hosts) {
  return hosts.some(allowed => host === allowed || host.endsWith(`.${allowed}`))
}

async function readJson(response) {
  const text = await response.text().catch(() => '')
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

function loginFailure(payload, status, fallback) {
  const message = typeof payload?.msg === 'string' && payload.msg !== '' ? payload.msg : fallback
  return new Error(`workbuddy sign-in: ${message} (${status}${payload?.code === undefined ? '' : `, code ${payload.code}`})`)
}

/**
 * A login URL is opened in the user's browser, so it must be https, on a host
 * this build trusts, and carry no credentials of its own.
 */
export function workbuddyLoginUrl(authUrl, realm) {
  const site = workbuddyLoginSite(realm)
  let url
  try {
    url = new URL(authUrl)
  } catch {
    throw new Error('workbuddy sign-in: the upstream returned an invalid login URL')
  }
  if (url.protocol !== 'https:' || url.username !== '' || url.password !== '' || !hostAllowed(url.hostname, site.hosts)) {
    throw new Error(`workbuddy sign-in: the upstream returned an untrusted login URL (${url.hostname})`)
  }
  return url.href
}

/** The `sub` claim of the access token, which the upstream uses as the user id. */
export function workbuddyUidFromToken(accessToken) {
  const parts = typeof accessToken === 'string' ? accessToken.split('.') : []
  if (parts.length < 2) return undefined
  try {
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'))
    for (const key of ['sub', 'uid', 'userId', 'user_id']) {
      if (typeof payload?.[key] === 'string' && payload[key] !== '') return payload[key]
    }
  } catch { /* not a JWT */ }
  return undefined
}

function expiryMs(value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return 0
  return Date.now() + value * 1000
}

/**
 * Begin a sign-in: get a state and the page that completes it.
 *
 * @param {object} [options]
 * @param {string} [options.realm] - `cn` or `global`
 * @param {typeof fetch} [options.fetch]
 * @param {AbortSignal} [options.signal]
 * @param {number} [options.timeoutMs]
 * @returns {Promise<{realm: string, state: string, authUrl: string}>}
 */
export async function startWorkBuddyLogin({ realm = 'cn', fetch: fetchImpl = fetch, signal, timeoutMs = 20_000 } = {}) {
  const site = workbuddyLoginSite(realm)
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  timer.unref?.()
  const onAbort = () => controller.abort()
  signal?.addEventListener('abort', onAbort, { once: true })
  try {
    const response = await fetchImpl(`${site.api}/v2/plugin/auth/state?platform=${encodeURIComponent(site.platform)}`, {
      method: 'POST',
      headers: loginHeaders(site),
      body: '{}',
      redirect: 'error',
      signal: controller.signal,
    })
    const payload = await readJson(response)
    if (!response.ok || payload?.code !== 0) {
      throw loginFailure(payload, response.status, 'the sign-in state could not be created')
    }
    const state = typeof payload.data?.state === 'string' ? payload.data.state : ''
    if (state === '' || state.length > 4096 || /[\u0000-\u0020\u007f]/.test(state)) {
      throw new Error('workbuddy sign-in: the upstream returned an invalid state')
    }
    const authUrl = workbuddyLoginUrl(typeof payload.data?.authUrl === 'string' ? payload.data.authUrl : '', site.realm)
    return { realm: site.realm, state, authUrl }
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener?.('abort', onAbort)
  }
}

/**
 * Ask once whether the browser sign-in finished.
 *
 * @returns {Promise<{done: false} | {done: true, credential: object}>}
 */
export async function pollWorkBuddyLogin({ realm = 'cn', state, fetch: fetchImpl = fetch, signal, timeoutMs = 20_000 } = {}) {
  const site = workbuddyLoginSite(realm)
  if (typeof state !== 'string' || state === '' || state.length > 4096) {
    throw new Error('workbuddy sign-in: a state is required')
  }
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  timer.unref?.()
  const onAbort = () => controller.abort()
  signal?.addEventListener('abort', onAbort, { once: true })
  try {
    const response = await fetchImpl(`${site.api}/v2/plugin/auth/token?state=${encodeURIComponent(state)}`, {
      headers: loginHeaders(site),
      redirect: 'error',
      signal: controller.signal,
    })
    const payload = await readJson(response)
    const code = Number(payload?.code)
    if (PENDING_CODES.has(code)) return { done: false }
    if (!response.ok || code !== 0) {
      throw loginFailure(payload, response.status, 'the sign-in did not complete')
    }
    const data = payload.data !== null && typeof payload.data === 'object' ? payload.data : {}
    const accessToken = typeof data.accessToken === 'string' ? data.accessToken : ''
    if (accessToken === '') throw new Error('workbuddy sign-in: the upstream returned no access token')
    const credential = {
      accessToken,
      refreshToken: typeof data.refreshToken === 'string' ? data.refreshToken : '',
      expiresAtMs: expiryMs(data.expiresIn),
      refreshExpiresAtMs: expiryMs(data.refreshExpiresIn),
      domain: typeof data.domain === 'string' ? data.domain : (site.realm === 'global' ? 'workbuddy.ai' : ''),
      realm: site.realm,
      source: 'login',
      sourcePath: '',
      uid: workbuddyUidFromToken(accessToken),
    }
    // The token is already enough. The account call only supplies a readable
    // name, so a failure here is not a failed sign-in.
    try {
      const info = await fetchImpl(`${site.api}/v2/plugin/login/account?state=${encodeURIComponent(state)}`, {
        headers: { ...loginHeaders(site), authorization: `Bearer ${accessToken}` },
        redirect: 'error',
        signal: controller.signal,
      })
      const body = await readJson(info)
      const account = body?.data !== null && typeof body.data === 'object' ? body.data : {}
      const nickname = [account.nickname, account.nickName, account.name, account.userName]
        .find(value => typeof value === 'string' && value !== '')
      if (nickname !== undefined) credential.nickname = nickname
      const uid = [account.uid, account.uin, account.userId, account.user_id]
        .find(value => typeof value === 'string' && value !== '')
      if (uid !== undefined && credential.uid === undefined) credential.uid = uid
      if (typeof account.enterpriseId === 'string' && account.enterpriseId !== '') credential.enterpriseId = account.enterpriseId
    } catch { /* the name is optional */ }
    return {
      done: true,
      credential: { ...credential, id: accountIdFor(credential), label: accountLabelFor(credential) },
    }
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener?.('abort', onAbort)
  }
}
