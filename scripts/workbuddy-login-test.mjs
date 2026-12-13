/**
 * Offline checks for the WorkBuddy browser sign-in and the added-account pool.
 *
 * A fake `fetch` stands in for the two upstream hosts, so the test proves the
 * handshake shape, the pending/success split, the URL check and the pool merge
 * without signing anything in.
 */

import assert from 'node:assert/strict'
import {
  pollWorkBuddyLogin,
  startWorkBuddyLogin,
  workbuddyLoginSite,
  workbuddyLoginUrl,
  workbuddyUidFromToken,
} from '../src/workbuddy-login.js'
import { loadWorkBuddyCredential, setWorkBuddyAccountPool } from '../src/workbuddy.js'

const checks = []
function check(name, fn) {
  checks.push({ name, fn })
}

function jwt(sub) {
  const payload = Buffer.from(JSON.stringify({ sub, exp: 9999999999 })).toString('base64url')
  return `eyJhbGciOiJub25lIn0.${payload}.sig`
}

function jsonResponse(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(body),
  }
}

check('the two builds keep their own hosts and platform', () => {
  assert.equal(workbuddyLoginSite('cn').api, 'https://copilot.tencent.com')
  assert.equal(workbuddyLoginSite('cn').platform, 'workbuddy')
  assert.equal(workbuddyLoginSite('global').api, 'https://www.workbuddy.ai')
  assert.equal(workbuddyLoginSite('global').platform, 'workbuddy-ai')
  assert.equal(workbuddyLoginSite('nonsense').realm, 'cn')
})

check('a login URL must be https and on a trusted host', () => {
  assert.match(workbuddyLoginUrl('https://workbuddy.cn/login?state=x', 'cn'), /^https:\/\/workbuddy\.cn\/login/)
  assert.match(workbuddyLoginUrl('https://www.workbuddy.ai/login?state=x', 'global'), /^https:\/\/www\.workbuddy\.ai\//)
  assert.throws(() => workbuddyLoginUrl('http://workbuddy.cn/login', 'cn'), /untrusted/)
  assert.throws(() => workbuddyLoginUrl('https://workbuddy.ai.evil.example/login', 'global'), /untrusted/)
  assert.throws(() => workbuddyLoginUrl('https://user:pass@workbuddy.ai/login', 'global'), /untrusted/)
})

check('start asks the realm host for a state and returns its page', async () => {
  const seen = []
  const fetch = async (url, init) => {
    seen.push({ url: String(url), init })
    return jsonResponse({ code: 0, data: { state: 'st-1', authUrl: 'https://workbuddy.ai/login?state=st-1' } })
  }
  const started = await startWorkBuddyLogin({ realm: 'global', fetch })
  assert.equal(started.state, 'st-1')
  assert.equal(started.realm, 'global')
  assert.equal(started.authUrl, 'https://workbuddy.ai/login?state=st-1')
  assert.equal(seen[0].url, 'https://www.workbuddy.ai/v2/plugin/auth/state?platform=workbuddy-ai')
  assert.equal(seen[0].init.method, 'POST')
  assert.equal(seen[0].init.headers['x-no-authorization'], 'true')
})

check('start refuses an auth page on a foreign host', async () => {
  const fetch = async () => jsonResponse({ code: 0, data: { state: 'st-1', authUrl: 'https://evil.example/login?state=st-1' } })
  await assert.rejects(startWorkBuddyLogin({ realm: 'global', fetch }), /untrusted/)
})

check('poll keeps waiting on 11217 and succeeds on 0', async () => {
  const answers = [
    jsonResponse({ code: 11217, msg: 'login ing...' }),
    jsonResponse({
      code: 0,
      data: {
        accessToken: jwt('uid-from-token'),
        refreshToken: 'refresh-1',
        expiresIn: 3600,
        refreshExpiresIn: 86400,
        domain: 'workbuddy.ai',
      },
    }),
    jsonResponse({ code: 0, data: { nickname: '杨某', uid: 'uid-from-token' } }),
  ]
  const fetch = async () => answers.shift()
  assert.deepEqual(await pollWorkBuddyLogin({ realm: 'global', state: 'st-1', fetch }), { done: false })
  const answer = await pollWorkBuddyLogin({ realm: 'global', state: 'st-1', fetch })
  assert.equal(answer.done, true)
  assert.equal(answer.credential.source, 'login')
  assert.equal(answer.credential.domain, 'workbuddy.ai')
  assert.equal(answer.credential.nickname, '杨某')
  assert.equal(answer.credential.realm, 'global')
  assert.equal(answer.credential.accessToken, jwt('uid-from-token'))
  assert.match(answer.credential.id, /^[0-9a-f]{16}$/)
  assert.match(answer.credential.label, /^杨某#uid-from/)
})

check('a missing token is a failure, not a pending answer', async () => {
  const fetch = async () => jsonResponse({ code: 0, data: {} })
  await assert.rejects(pollWorkBuddyLogin({ realm: 'cn', state: 'st-1', fetch }), /no access token/)
})

check('the uid comes from the token payload', () => {
  assert.equal(workbuddyUidFromToken(jwt('u-9')), 'u-9')
  assert.equal(workbuddyUidFromToken('not-a-jwt'), undefined)
})

check('a stored account serves requests without the desktop app', async () => {
  setWorkBuddyAccountPool({
    read: () => [{
      id: 'abc', source: 'login', label: '浏览器账号#u1',
      accessToken: jwt('u1'), refreshToken: 'r', expiresAtMs: Date.now() + 3600_000, domain: '',
    }],
    save: () => {},
  })
  try {
    const loaded = await loadWorkBuddyCredential({ authDirs: [], env: {} })
    assert.equal(loaded.label, '浏览器账号#u1')
    assert.equal(loaded.accountId, 'abc')
  } finally {
    setWorkBuddyAccountPool(null)
  }
})

check('the host routes serve start, poll and remove', async () => {
  const { createApiRoutes } = await import('../index.js')
  const workbuddy = {
    snapshot: async () => ({ ok: true, accounts: [] }),
    loginStart: async realm => ({ realm, state: 'st', authUrl: 'https://www.workbuddy.ai/login?state=st' }),
    loginPoll: async (state, realm) => ({ done: true, credential: { id: 'a1', label: '杨某#u1' }, accounts: [{ id: 'a1', label: '杨某#u1', realm }] }),
    remove: id => ({ ok: true, removed: id === 'a1' ? 1 : 0, accounts: [] }),
  }
  const { callRoute } = await import('./lib/fake-kernel.mjs')
  const handler = createApiRoutes({ settings: { get: () => ({}) }, workbuddy })
  const call = (method, path, body) => callRoute(handler, method, `/api/our-free-model${path}`, body)
  const start = await call('POST', '/workbuddy/login/start', { realm: 'global' })
  assert.equal(start.status, 200, JSON.stringify(start.json))
  assert.equal(start.json.realm, 'global')
  assert.match(start.json.authUrl, /^https:\/\/www\.workbuddy\.ai\//)
  const pending = await call('POST', '/workbuddy/login/poll', {})
  assert.equal(pending.status, 400)
  const done = await call('POST', '/workbuddy/login/poll', { state: 'st', realm: 'global' })
  assert.equal(done.json.done, true)
  assert.equal(done.json.account.label, '杨某#u1')
  const removed = await call('POST', '/workbuddy/account/remove', { id: 'a1' })
  assert.equal(removed.json.removed, 1)
})

check('each provider card reads only its own build', async () => {
  const cn = { id: 'cn1', source: 'login', label: '国内账号', accessToken: jwt('u-cn'), refreshToken: '', expiresAtMs: Date.now() + 3600_000, domain: '' }
  const global = { id: 'gl1', source: 'login', label: '国际账号', accessToken: jwt('u-gl'), refreshToken: '', expiresAtMs: Date.now() + 3600_000, domain: 'workbuddy.ai' }
  setWorkBuddyAccountPool({ read: () => [cn, global], save: () => {} })
  try {
    assert.equal((await loadWorkBuddyCredential({ authDirs: [], env: {}, realm: 'cn' })).label, '国内账号')
    assert.equal((await loadWorkBuddyCredential({ authDirs: [], env: {}, realm: 'global' })).label, '国际账号')
    setWorkBuddyAccountPool({ read: () => [cn], save: () => {} })
    const missing = await loadWorkBuddyCredential({ authDirs: [], env: {}, realm: 'global' })
    assert.match(missing.error, /国际版/)
  } finally {
    setWorkBuddyAccountPool(null)
  }
})

let failed = 0
for (const { name, fn } of checks) {
  try {
    await fn()
    console.log(`ok - ${name}`)
  } catch (error) {
    failed += 1
    console.error(`not ok - ${name}`)
    console.error(error)
  }
}
if (failed > 0) process.exit(1)
console.log(`workbuddy-login: all ${checks.length} checks passed`)
