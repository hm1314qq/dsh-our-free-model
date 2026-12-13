/**
 * WorkBuddy billing: the credit balance dashboard reads and the daily check-in.
 *
 * The account is the same one the chat lane uses (the desktop app's sign-in).
 * These calls are read-mostly: `fetchWorkBuddyCredits` and
 * `fetchWorkBuddyCheckinStatus` change nothing, and `claimWorkBuddyCheckin` is
 * the single write — the one the daily scheduler calls, and the one a user can
 * ask for by hand.
 *
 * ## The routes
 *
 * Billing lives on a different host from chat: the domestic origin is
 * `www.codebuddy.cn` while chat is `copilot.tencent.com`; an international
 * account uses its own brand host for both. Sending a billing call to the chat
 * host answers an HTML 404, which is why `billingBase` exists rather than
 * reusing `workbuddyBase` blindly.
 *
 * ## The envelope
 *
 * Every answer is `{ code, msg, data }`, and `code` may arrive as a number or a
 * numeric string. `0` is success; the check-in routes also use a handful of
 * business codes for "already claimed today" and "the campaign is not open",
 * neither of which is a failure: treating them as errors would retry all day
 * and paint a refusal the user cannot act on.
 *
 * @module src/workbuddy-billing
 */

import { workbuddyBase, workbuddyRegion } from './workbuddy.js'

/** Domestic billing/billing-console origin. */
export const WORKBUDDY_BILLING_CN_BASE = 'https://www.codebuddy.cn'

const CREDITS_PATH = '/v2/billing/meter/get-user-resource'
const CHECKIN_STATUS_PATH = '/v2/billing/meter/checkin-activity-status'
const CHECKIN_CLAIM_PATH = '/v2/billing/meter/daily-checkin'

/** The desktop client's billing user agent. The gateway refuses others. */
const BILLING_UA = 'WorkBuddy/5.5.6 WorkBuddy/5.5.6 CLI/2.137.1'

/** Check-in codes that mean "today is already claimed": a success, not an error. */
const ALREADY_CHECKED_IN = new Set([1001, 10001])

/** Check-in codes that mean "the campaign is not open": wait for the next day. */
const CHECKIN_INACTIVE = new Set([1002, 1003, 40901, 41000])

/** A pack whose credits expire inside this window counts as expiring soon. */
const EXPIRING_SOON_MS = 72 * 60 * 60 * 1000

/** Billing origin for one credential. */
export function workbuddyBillingBase(credential) {
  return workbuddyRegion(credential) === 'global'
    ? workbuddyBase(credential)
    : WORKBUDDY_BILLING_CN_BASE
}

/** Headers the billing routes answer. */
export function workbuddyBillingHeaders(credential) {
  const headers = {
    authorization: `Bearer ${credential.accessToken}`,
    accept: 'application/json',
    'content-type': 'application/json',
    'x-product': 'SaaS',
    'x-product-code': 'workbuddy',
    'user-agent': BILLING_UA,
  }
  if (typeof credential.uid === 'string' && credential.uid !== '') headers['x-user-id'] = credential.uid
  if (typeof credential.enterpriseId === 'string' && credential.enterpriseId !== '') {
    headers['x-enterprise-id'] = credential.enterpriseId
    headers['x-tenant-id'] = credential.enterpriseId
  }
  if (typeof credential.domain === 'string' && credential.domain !== '') headers['x-domain'] = credential.domain
  return headers
}

/** Did a gateway answer an HTML page instead of the JSON envelope? */
function isGatewayRejection(status, text) {
  if (status !== 401 && status !== 403) return false
  const head = text.slice(0, 512).toLowerCase()
  return head.includes('<html') || head.includes('openresty') || head.includes('apisix')
}

/**
 * Read one billing answer.
 *
 * A stale sign-in is refused by the gateway itself with an HTML 401, which the
 * JSON reader would report as "non-JSON" — true but not actionable. Say what it
 * means instead: sign in again in the desktop app.
 */
export function readWorkBuddyEnvelope(status, text) {
  if (isGatewayRejection(status, text)) {
    throw new Error('WorkBuddy 拒绝了这份登录态（HTTP 401）。请在 WorkBuddy 桌面 App 里重新登录后再试。')
  }
  let parsed
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new Error(`WorkBuddy 返回了非 JSON 内容（HTTP ${status}）：${text.slice(0, 160)}`)
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`WorkBuddy 返回了意外的内容（HTTP ${status}）`)
  }
  const raw = parsed.code
  const code = typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : raw
  return {
    status,
    code: typeof code === 'number' && Number.isFinite(code) ? code : 0,
    msg: typeof parsed.msg === 'string' ? parsed.msg : '',
    data: parsed.data,
  }
}

/** One POST against the billing host, with a timeout and optional caller abort. */
async function postBilling(credential, path, body, { fetch: fetchImpl = fetch, signal, timeoutMs = 20_000 } = {}) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  timer.unref?.()
  const onAbort = () => controller.abort()
  signal?.addEventListener('abort', onAbort, { once: true })
  try {
    const response = await fetchImpl(`${workbuddyBillingBase(credential)}${path}`, {
      method: 'POST',
      headers: workbuddyBillingHeaders(credential),
      body: JSON.stringify(body),
      redirect: 'error',
      signal: controller.signal,
    })
    const text = await response.text().catch(() => '')
    return readWorkBuddyEnvelope(response.status, text)
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener?.('abort', onAbort)
  }
}

/** Fail an envelope whose business code is not success, keeping the vendor words. */
function envelopeFailure(what, envelope) {
  const detail = envelope.msg !== '' ? envelope.msg : `code ${envelope.code}`
  return new Error(`WorkBuddy ${what}失败（HTTP ${envelope.status}）：${detail.slice(0, 200)}`)
}

function asRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value : {}
}

function numberField(record, key) {
  const value = record[key]
  return typeof value === 'number' && Number.isFinite(value) ? value : 0
}

/** An upstream stamp is either epoch ms or a local `YYYY-MM-DD HH:mm:ss` string. */
function parseStamp(value) {
  if (typeof value === 'number' && value > 1e12) return value
  if (typeof value === 'string' && value !== '') {
    const parsed = Date.parse(value.replace(' ', 'T'))
    if (!Number.isNaN(parsed)) return parsed
  }
  return undefined
}

/**
 * Fold one package row into the card's shape.
 *
 * The upstream calls a monthly pack `CapacityType: 4` and a purchased one-off
 * pack `2`; only `CapacityRemain` (one-off) or `CycleCapacityRemain` (periodic)
 * is spendable. An expired or empty one-off pack contributes nothing, and
 * dropping it here keeps the total honest.
 */
function readCreditPackage(row, nowMs) {
  const account = asRecord(row)
  const capacityType = numberField(account, 'CapacityType')
  const monthly = capacityType === 4
  const periodic = monthly || capacityType === 2
  const remain = Math.max(0, numberField(account, periodic ? 'CycleCapacityRemain' : 'CapacityRemain'))
  const cycleEndMs = parseStamp(account.CycleEndTime)
  const expiresAtMs = monthly
    ? undefined
    : capacityType === 2
      ? parseStamp(account.DeductionEndTime)
      : parseStamp(account.ExpiredTime) ?? cycleEndMs
  if (expiresAtMs !== undefined && expiresAtMs <= nowMs) return null
  if (!periodic && remain <= 0) return null
  return {
    packageName: typeof account.PackageName === 'string' && account.PackageName !== '' ? account.PackageName : '积分包',
    remain,
    size: numberField(account, periodic ? 'CycleCapacitySize' : 'CapacitySize'),
    monthly,
    ...(expiresAtMs === undefined ? {} : { expiresAtMs }),
    ...(monthly && cycleEndMs !== undefined ? { refreshAtMs: cycleEndMs + 1000 } : {}),
  }
}

/**
 * Turn the resource document into a balance.
 *
 * Exported for the test: the parsing is where the money claims live, and a
 * fixture is cheaper than a live account with a purchased pack.
 */
export function parseWorkBuddyCredits(data, nowMs = Date.now()) {
  const rows = asRecord(asRecord(asRecord(data).Response).Data).Accounts
  const packages = []
  let total = 0
  let expiringSoon = 0
  let nearestExpiryMs
  for (const row of Array.isArray(rows) ? rows : []) {
    const pack = readCreditPackage(row, nowMs)
    if (pack === null) continue
    total += pack.remain
    if (pack.expiresAtMs !== undefined) {
      if (nearestExpiryMs === undefined || pack.expiresAtMs < nearestExpiryMs) nearestExpiryMs = pack.expiresAtMs
      if (pack.expiresAtMs - nowMs <= EXPIRING_SOON_MS) expiringSoon += pack.remain
    }
    packages.push(pack)
  }
  return { total, packages, expiringSoon, ...(nearestExpiryMs === undefined ? {} : { nearestExpiryMs }) }
}

/** Read the credit balance. Does not spend anything. */
export async function fetchWorkBuddyCredits(credential, options = {}) {
  const envelope = await postBilling(credential, CREDITS_PATH, {
    PageNumber: 1,
    PageSize: 100,
    ProductCode: 'p_tcaca',
    Status: [0, 3],
    PackageEndTimeRangeBegin: stampText(new Date()),
    PackageEndTimeRangeEnd: stampText(new Date(Date.now() + 1000 * 24 * 60 * 60 * 365 * 100)),
  }, options)
  if (envelope.code !== 0) throw envelopeFailure('积分查询', envelope)
  return parseWorkBuddyCredits(envelope.data)
}

function stampText(date) {
  const pad = value => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

/** The check-in card's shape. */
export function parseWorkBuddyCheckinStatus(data) {
  const record = asRecord(data)
  return {
    active: record.active === true,
    todayCheckedIn: record.today_checked_in === true,
    streakDays: numberField(record, 'streak_days'),
    dailyCredit: numberField(record, 'daily_credit'),
    todayCredit: numberField(record, 'today_credit'),
    isStreakDay: record.is_streak_day === true,
    nextStreakDay: numberField(record, 'next_streak_day'),
    streakBonusDays: numberField(record, 'streak_bonus_days'),
    streakBonusCredit: numberField(record, 'streak_bonus_credit'),
    ...(typeof record.claim_button_text === 'string' && record.claim_button_text !== ''
      ? { claimButtonText: record.claim_button_text }
      : {}),
  }
}

/** Read today's check-in state without changing it. */
export async function fetchWorkBuddyCheckinStatus(credential, options = {}) {
  const envelope = await postBilling(credential, CHECKIN_STATUS_PATH, {}, options)
  if (CHECKIN_INACTIVE.has(envelope.code)) {
    return {
      active: false, todayCheckedIn: false, streakDays: 0, dailyCredit: 0, todayCredit: 0,
      isStreakDay: false, nextStreakDay: 0, streakBonusDays: 0, streakBonusCredit: 0,
    }
  }
  if (envelope.code !== 0) throw envelopeFailure('签到状态查询', envelope)
  return parseWorkBuddyCheckinStatus(envelope.data)
}

/**
 * Claim today's reward.
 *
 * A repeat claim and a closed campaign both answer a success with no credits;
 * `already` and `inactive` say which, so the caller can report "today is
 * already claimed" instead of an error it would retry forever.
 */
export async function claimWorkBuddyCheckin(credential, options = {}) {
  const envelope = await postBilling(credential, CHECKIN_CLAIM_PATH, {}, options)
  if (ALREADY_CHECKED_IN.has(envelope.code)) {
    return { credit: 0, streakDays: numberField(asRecord(envelope.data), 'streak_days'), isStreakDay: false, already: true, inactive: false }
  }
  if (CHECKIN_INACTIVE.has(envelope.code)) {
    return { credit: 0, streakDays: 0, isStreakDay: false, already: false, inactive: true }
  }
  if (envelope.code !== 0) throw envelopeFailure('签到', envelope)
  const data = asRecord(envelope.data)
  return { credit: numberField(data, 'credit'), streakDays: numberField(data, 'streak_days'), isStreakDay: data.is_streak_day === true, already: false, inactive: false }
}
