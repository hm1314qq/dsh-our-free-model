/**
 * Native WorkBuddy channel: credential parsing, region choice, body shape and wiring.
 *
 * All offline: the auth documents are fixtures in a temp directory and the one
 * network call (token refresh) uses an injected fetch. Nothing here proves the
 * real upstream answers — that needs a signed-in machine and is not a unit test.
 *
 * Run: node scripts/workbuddy-test.mjs
 */
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  WORKBUDDY_ENCRYPTED_CODE,
  defaultAuthDirs,
  workbuddyCommonHeaders,
  discoverWorkBuddyAccounts,
  loadWorkBuddyCredential,
  parseWorkBuddyAuth,
  prepareWorkBuddyBody,
  refreshWorkBuddyCredential,
  workbuddyChatUrl,
  workbuddyModelsUrl,
  workbuddyRegion,
} from '../src/workbuddy.js'
import { buildAggregateCatalog, resolveProvider } from '../src/aggregate.js'

let failures = 0
const check = (name, fn) => {
  try { fn(); console.log(`  ok  ${name}`) }
  catch (error) { failures += 1; console.error(`FAIL  ${name} — ${error.message}`) }
}
const checkAsync = async (name, fn) => {
  try { await fn(); console.log(`  ok  ${name}`) }
  catch (error) { failures += 1; console.error(`FAIL  ${name} — ${error.message}`) }
}

const CN_DOC = {
  auth: { accessToken: 'cn-token', refreshToken: 'cn-refresh', expiresAt: Date.now() + 3_600_000, domain: '' },
  account: { nickname: '国内号', uid: 'uid-cn-1' },
}
const GLOBAL_DOC = {
  auth: { accessToken: 'global-token', refreshToken: 'global-refresh', expiresAt: Date.now() + 3_600_000, domain: 'workbuddy.ai' },
  account: { nickname: 'Global', uid: 'uid-global-1' },
}

check('the default directories follow the desktop app on each platform', () => {
  const win = defaultAuthDirs('win32', 'C:\\Users\\me', { LOCALAPPDATA: 'C:\\Local', APPDATA: 'C:\\Roaming' })
  assert.ok(win.some(dir => dir.endsWith(join('CodeBuddyExtension', 'Data', 'Public', 'auth'))))
  assert.ok(win[0].startsWith('C:\\Local'))
  assert.ok(defaultAuthDirs('darwin', '/Users/me', {}).some(dir => dir.includes('Application Support')))
  assert.ok(defaultAuthDirs('linux', '/home/me', {}).some(dir => dir.includes('.config')))
})

check('plain documents parse, and a sealed token is reported as sealed', () => {
  const credential = parseWorkBuddyAuth(JSON.stringify(CN_DOC), 'cn.info')
  assert.equal(credential.accessToken, 'cn-token')
  assert.equal(credential.nickname, '国内号')
  assert.equal(workbuddyRegion(credential), 'cn')
  assert.throws(
    () => parseWorkBuddyAuth(JSON.stringify({ auth: { accessToken: { $wbEncrypted: 1, envelope: 'x' } } }), 'sealed.info'),
    error => error.code === WORKBUDDY_ENCRYPTED_CODE,
  )
})

check('the gateway follows the sign-in domain', () => {
  const cn = parseWorkBuddyAuth(JSON.stringify(CN_DOC), 'cn.info')
  const global = parseWorkBuddyAuth(JSON.stringify(GLOBAL_DOC), 'global.info')
  assert.equal(workbuddyChatUrl(cn), 'https://copilot.tencent.com/v2/chat/completions')
  assert.equal(workbuddyChatUrl(global), 'https://www.workbuddy.ai/v2/chat/completions')
  assert.ok(workbuddyModelsUrl(cn).endsWith('/v2/enterprises/personal/models'))
  assert.ok(workbuddyModelsUrl(global).endsWith('/v3/config'))
  // A China desktop login names its own domain; it must stay on the China lane.
  const cnNamed = parseWorkBuddyAuth(JSON.stringify({ ...CN_DOC, auth: { ...CN_DOC.auth, domain: 'www.workbuddy.cn' } }), 'cn.info')
  assert.equal(workbuddyRegion(cnNamed), 'cn')
  assert.equal(workbuddyChatUrl(cnNamed), 'https://copilot.tencent.com/v2/chat/completions')
  assert.ok(workbuddyModelsUrl(cnNamed).endsWith('/v2/enterprises/personal/models'))
  assert.equal(workbuddyCommonHeaders(cnNamed)['x-domain'], 'www.workbuddy.cn')
  // A document with no domain names none: no header is invented for the gap.
  assert.equal(workbuddyCommonHeaders(cn)['x-domain'], undefined)
})

check('the body is forced into the shape the upstream accepts', () => {
  const body = JSON.parse(prepareWorkBuddyBody(JSON.stringify({
    messages: [{ role: 'developer', content: 'be brief' }, { role: 'user', content: 'hi' }],
    tool_choice: { type: 'none' },
    tools: [{ type: 'function', function: { name: 'f' } }],
    reasoning_effort: 'off',
    stream: false,
  }), 'cn'))
  assert.equal(body.messages[0].role, 'system')
  assert.equal(body.stream, true)
  assert.deepEqual(body.stream_options, { include_usage: true })
  assert.equal(body.tool_choice, undefined)
  assert.equal(body.tools, undefined)
  assert.equal(body.reasoning_effort, undefined)

  const global = JSON.parse(prepareWorkBuddyBody(JSON.stringify({ messages: [{ role: 'user', content: 'hi' }] }), 'global'))
  assert.equal(global.messages[0].role, 'system')
  assert.equal(global.messages[1].content, 'hi')
})

await checkAsync('discovery prefers the live sign-in and skips unusable files', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'ofm-workbuddy-'))
  try {
    await writeFile(join(directory, 'workbuddy-desktop.info'), JSON.stringify(CN_DOC))
    await writeFile(join(directory, 'workbuddy-desktop.2020.info'), JSON.stringify({ ...CN_DOC, auth: { ...CN_DOC.auth, accessToken: 'old-token' } }))
    await writeFile(join(directory, 'broken.info'), 'not json')
    await writeFile(join(directory, 'sealed.info'), JSON.stringify({ auth: { accessToken: { $wbEncrypted: 1, envelope: 'x' } } }))
    const found = await discoverWorkBuddyAccounts({ env: { WORKBUDDY_AUTH_FILE: directory }, authDirs: [directory], allowEncrypted: false })
    assert.equal(found.accounts.length, 1)
    assert.equal(found.accounts[0].accessToken, 'cn-token')
    assert.equal(found.sealed, 1)
    const loaded = await loadWorkBuddyCredential({ env: { WORKBUDDY_AUTH_FILE: directory }, authDirs: [directory] })
    assert.equal(loaded.credential.accessToken, 'cn-token')
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

await checkAsync('an expired token is refreshed through the grant endpoint', async () => {
  const credential = {
    ...parseWorkBuddyAuth(JSON.stringify({ ...CN_DOC, auth: { ...CN_DOC.auth, expiresAt: Date.now() - 1000 } }), 'cn.info'),
    id: 'acct-1',
    label: '国内号',
  }
  const seen = []
  const next = await refreshWorkBuddyCredential(credential, {
    fetch: async (url, init) => {
      seen.push({ url, headers: init.headers })
      return new Response(JSON.stringify({ code: 0, msg: 'ok', data: { accessToken: 'fresh-token', expiresIn: 3600 } }), { status: 200 })
    },
  })
  assert.equal(next.accessToken, 'fresh-token')
  assert.equal(seen[0].url, 'https://copilot.tencent.com/v2/plugin/auth/token/refresh')
  assert.equal(seen[0].headers['x-refresh-token'], 'cn-refresh')
})

await checkAsync('the aggregate lane lists the channel and builds its endpoint from the local account', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'ofm-workbuddy-'))
  try {
    await writeFile(join(directory, 'workbuddy-desktop.info'), JSON.stringify(GLOBAL_DOC))
    const rows = buildAggregateCatalog({ providers: { workbuddy: { enabled: true } } })
    assert.ok(rows.length > 0)
    assert.equal(rows[0].providerId, 'workbuddy')
    assert.equal(rows[0].wire, 'chat')
    const loaded = await loadWorkBuddyCredential({ env: { WORKBUDDY_AUTH_FILE: directory }, authDirs: [directory] })
    const resolved = resolveProvider({ providers: { workbuddy: { enabled: true } } }, 'workbuddy', loaded)
    assert.equal(resolved.chatUrl, 'https://www.workbuddy.ai/v2/chat/completions')
    assert.equal(resolved.headers.authorization, 'Bearer global-token')
    assert.throws(() => resolveProvider({ providers: { workbuddy: { enabled: true } } }, 'workbuddy', undefined))
    // Both builds are keyless, so an enabled row is enough for the picker to
    // offer their models; the seed writes exactly these rows.
    const both = buildAggregateCatalog({ providers: { workbuddy: { enabled: true }, 'workbuddy-ai': { enabled: true } } })
    assert.equal(both.filter(row => row.providerId === 'workbuddy').length, 21)
    assert.equal(both.filter(row => row.providerId === 'workbuddy-ai').length, 21)
    assert.ok(both.every(row => row.channel === 'aggregate'))
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

if (failures > 0) {
  console.error(`workbuddy: ${failures} failure(s)`)
  process.exitCode = 1
} else {
  console.log('workbuddy: all checks passed')
}
