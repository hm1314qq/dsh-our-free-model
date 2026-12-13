/**
 * Offline checks for the WorkBuddy billing lane and its daily scheduler.
 *
 * Everything runs against a fake `fetch` and a fake clock, so the test proves
 * the parsing, the "already claimed is a success" rules and the once-per-day
 * record without touching a real account.
 */

import assert from 'node:assert/strict'
import {
  WORKBUDDY_BILLING_CN_BASE,
  claimWorkBuddyCheckin,
  fetchWorkBuddyCheckinStatus,
  fetchWorkBuddyCredits,
  parseWorkBuddyCredits,
  readWorkBuddyEnvelope,
  workbuddyBillingBase,
  workbuddyBillingHeaders,
} from '../src/workbuddy-billing.js'
import {
  createWorkBuddyCheckin,
  sanitizeWorkBuddyCheckin,
  workbuddyCheckinDate,
} from '../src/workbuddy-checkin.js'

const CN = { accessToken: 'cn-token', uid: 'uid-1', domain: '', enterpriseId: '' }
const GLOBAL = { accessToken: 'global-token', uid: 'uid-2', domain: 'workbuddy.ai' }

const checks = []
function check(name, fn) {
  checks.push({ name, fn })
}

check('billing follows the account region and carries its identity', () => {
  assert.equal(workbuddyBillingBase(CN), WORKBUDDY_BILLING_CN_BASE)
  assert.equal(workbuddyBillingBase(GLOBAL), 'https://www.workbuddy.ai')
  const headers = workbuddyBillingHeaders(CN)
  assert.equal(headers.authorization, 'Bearer cn-token')
  assert.equal(headers['x-product-code'], 'workbuddy')
  assert.equal(headers['x-user-id'], 'uid-1')
  assert.equal(headers['x-domain'], undefined)
  assert.equal(workbuddyBillingHeaders(GLOBAL)['x-domain'], 'workbuddy.ai')
})

check('an HTML 401 becomes the sign-in sentence, not "non-JSON"', () => {
  assert.throws(() => readWorkBuddyEnvelope(401, '<html><body>openresty</body></html>'),
    /重新登录/)
  assert.throws(() => readWorkBuddyEnvelope(200, 'not json'), /非 JSON/)
  // A numeric string is still a business code, and 0 is success.
  assert.deepEqual(readWorkBuddyEnvelope(200, JSON.stringify({ code: '41000', msg: '未开放' })),
    { status: 200, code: 41000, msg: '未开放', data: undefined })
})

check('the balance counts only spendable packs', () => {
  const now = Date.UTC(2026, 11, 11, 4, 0, 0)
  const soon = now + 60 * 60 * 1000
  const data = {
    Response: { Data: { Accounts: [
      // A monthly pack: refreshes, never expires, always spendable.
      { PackageName: 'Pro', CapacityType: 4, CycleCapacitySize: 500, CycleCapacityRemain: 120, CycleEndTime: '2027-01-01 00:00:00' },
      // A periodic pack that still has credits and a deduction deadline: the
      // upstream keeps its spendable number in the Cycle fields.
      { PackageName: 'Booster', CapacityType: 2, CycleCapacitySize: 200, CycleCapacityRemain: 80, DeductionEndTime: soon },
      // Expired one-off pack: dropped.
      { PackageName: 'Old', CapacityType: 1, CapacitySize: 50, CapacityRemain: 50, ExpiredTime: '2026-01-01 00:00:00' },
      // One-off pack with nothing left: dropped.
      { PackageName: 'Empty', CapacityType: 1, CapacitySize: 50, CapacityRemain: 0 },
    ] } },
  }
  const credits = parseWorkBuddyCredits(data, now)
  assert.equal(credits.total, 200)
  assert.equal(credits.expiringSoon, 80)
  assert.equal(credits.nearestExpiryMs, soon)
  assert.deepEqual(credits.packages.map(row => row.packageName), ['Pro', 'Booster'])
  assert.equal(credits.packages[0].monthly, true)
})

check('a closed or refused check-in status is read, not thrown', async () => {
  const answers = [
    { status: 200, body: { code: '41000', msg: '活动未开放' } },
    { status: 200, body: { code: 0, data: { active: true, today_checked_in: true, streak_days: 4, daily_credit: 20, today_credit: 20 } } },
  ]
  const fetchImpl = async () => {
    const next = answers.shift()
    return new Response(JSON.stringify(next.body), { status: next.status })
  }
  const inactive = await fetchWorkBuddyCheckinStatus(CN, { fetch: fetchImpl })
  assert.equal(inactive.active, false)
  const live = await fetchWorkBuddyCheckinStatus(CN, { fetch: fetchImpl })
  assert.equal(live.active, true)
  assert.equal(live.todayCheckedIn, true)
  assert.equal(live.streakDays, 4)
})

check('already-claimed and closed-campaign answers are successes', async () => {
  const answers = [{ code: 1001, data: { streak_days: 3 } }, { code: 1002 }, { code: 0, data: { credit: 20, streak_days: 2 } }]
  const fetchImpl = async () => new Response(JSON.stringify(answers.shift()), { status: 200 })
  const already = await claimWorkBuddyCheckin(CN, { fetch: fetchImpl })
  assert.equal(already.already, true)
  assert.equal(already.credit, 0)
  assert.equal(already.streakDays, 3)
  const inactive = await claimWorkBuddyCheckin(CN, { fetch: fetchImpl })
  assert.equal(inactive.inactive, true)
  const claimed = await claimWorkBuddyCheckin(CN, { fetch: fetchImpl })
  assert.equal(claimed.credit, 20)
  assert.equal(claimed.already, false)
})

check('a credit read failure keeps the vendor words', async () => {
  const fetchImpl = async () => new Response(JSON.stringify({ code: 41001, msg: '积分服务暂时不可用' }), { status: 200 })
  await assert.rejects(fetchWorkBuddyCredits(CN, { fetch: fetchImpl }), /积分服务暂时不可用/)
})

check('the check-in day is UTC+8, not the machine calendar', () => {
  // 2026-12-11T23:30Z is 2026-12-12 07:30 in UTC+8.
  assert.equal(workbuddyCheckinDate(Date.UTC(2026, 11, 11, 23, 30)), '2026-12-12')
  assert.deepEqual(sanitizeWorkBuddyCheckin({}), { enabled: true, lastDate: '', lastResult: '', lastAt: 0 })
  assert.equal(sanitizeWorkBuddyCheckin({ enabled: false }).enabled, false)
  assert.equal(sanitizeWorkBuddyCheckin({ lastDate: 'yesterday' }).lastDate, '')
})

check('the scheduler claims once a day and only records a settled day', async () => {
  let now = Date.UTC(2026, 11, 11, 2, 0)
  let doc = { enabled: true }
  const runs = []
  const outcomes = [{ ok: true, text: '已领取 20 积分', coversToday: true }]
  const instance = createWorkBuddyCheckin({
    read: () => doc,
    write: next => { doc = next },
    run: async () => {
      runs.push(workbuddyCheckinDate(now))
      return outcomes.shift() ?? { ok: true, text: 'noop', coversToday: true }
    },
    now: () => now,
    delayMs: 0,
    tickMs: 0,
    schedule: () => ({ cancel() {} }),
    scheduleTick: () => ({ cancel() {} }),
  })
  instance.start()
  await new Promise(resolve => setTimeout(resolve, 5))
  assert.equal(runs.length, 1)
  assert.equal(doc.lastDate, '2026-12-11')
  assert.equal(doc.lastResult, '已领取 20 积分')
  await instance.runIfDue()
  assert.equal(runs.length, 1, 'the same UTC+8 day must not claim twice')

  // A failure does not mark the day, so a later tick retries.
  now = Date.UTC(2026, 11, 12, 2, 0)
  outcomes.push({ ok: false, text: '网络失败', coversToday: false })
  await instance.runIfDue()
  assert.equal(doc.lastDate, '2026-12-11')
  assert.equal(doc.lastResult, '网络失败')
  outcomes.push({ ok: true, text: '已领取 20 积分', coversToday: true })
  await instance.runIfDue()
  assert.equal(doc.lastDate, '2026-12-12')

  // The switch off means no run at all, including after a new day.
  await instance.setEnabled(false)
  now = Date.UTC(2026, 11, 13, 2, 0)
  const before = runs.length
  await instance.runIfDue()
  assert.equal(runs.length, before)
  instance.stop()
})

check('a manual claim counts as today', () => {
  let doc = { enabled: true }
  const instance = createWorkBuddyCheckin({
    read: () => doc, write: next => { doc = next }, run: async () => ({ ok: true, text: '', coversToday: true }),
    now: () => Date.UTC(2026, 11, 11, 2, 0), delayMs: 0, tickMs: 0,
  })
  const state = instance.noteClaimed('已领取 20 积分')
  assert.equal(state.ranToday, true)
  assert.equal(doc.lastResult, '已领取 20 积分')
})

check('the host routes serve the snapshot, the claim and the switch', async () => {
  const { createApiRoutes } = await import('../index.js')
  let auto = { enabled: true, lastDate: '', lastResult: '', lastAt: 0, ranToday: false, running: false }
  const workbuddy = {
    snapshot: async realm => ({ ok: true, realm: realm === 'global' ? 'global' : 'cn', account: 'fixture', accounts: [], credits: { total: 42, packages: [], expiringSoon: 0 }, checkin: { active: true, todayCheckedIn: false }, creditsError: '', checkinError: '', auto }),
    claim: async () => ({ ok: true, credit: 20, checkin: { active: true, todayCheckedIn: true }, auto }),
    setAuto: async (realm, enabled) => { auto = { ...auto, enabled }; return { ok: true, auto, realm } },
    setChannelEnabled: async (realm, enabled) => ({ ok: true, realm: realm === 'global' ? 'global' : 'cn', enabled }),
  }
  const { callRoute } = await import('./lib/fake-kernel.mjs')
  const handler = createApiRoutes({ settings: { get: () => ({}) }, workbuddy })
  const call = (method, path, body) => callRoute(handler, method, `/api/our-free-model${path}`, body)
  const read = await call('GET', '/workbuddy/credits')
  assert.equal(read.status, 200, JSON.stringify(read.json))
  assert.equal(read.json.credits.total, 42)
  assert.equal(read.json.realm, 'cn')
  const readGlobal = await call('GET', '/workbuddy/credits?realm=global')
  assert.equal(readGlobal.json.realm, 'global')
  const claim = await call('POST', '/workbuddy/checkin', {})
  assert.equal(claim.status, 200)
  assert.equal(claim.json.credit, 20)
  const off = await call('POST', '/workbuddy/checkin/auto', { enabled: false, realm: 'global' })
  assert.equal(off.json.auto.enabled, false)
  assert.equal(off.json.realm, 'global')
  const channel = await call('POST', '/workbuddy/channel', { realm: 'cn', enabled: false })
  assert.equal(channel.status, 200)
  assert.equal(channel.json.enabled, false)
})

for (const { name, fn } of checks) {
  try {
    await fn()
    console.log(`  ok  ${name}`)
  } catch (error) {
    console.error(`  FAIL ${name}`)
    throw error
  }
}
console.log(`\nworkbuddy-billing: all ${checks.length} checks passed`)
