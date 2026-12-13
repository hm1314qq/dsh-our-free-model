/**
 * The daily WorkBuddy check-in: one run per UTC+8 day, recorded in the plugin's
 * settings file.
 *
 * Why this is not part of the bundled channel pack: the pack signs its own
 * accounts through its own pool. The WorkBuddy account is the desktop app's
 * sign-in, discovered by `src/workbuddy.js`, and the pack has never heard of it.
 * The behaviour is the same one the pack gives its providers — delay after
 * boot, one round per day, a failure retried later, a manual claim that still
 * counts — so the two read as one feature from the settings page.
 *
 * ## What counts as "today is done"
 *
 * Only evidence that today's reward is settled: a real claim, or the status
 * saying today is already checked in. A failed read or a closed campaign does
 * not mark the day, so the next tick tries again; a fixed upper bound on
 * retries keeps a broken account from hammering the upstream all day.
 *
 * @module src/workbuddy-checkin
 */

/** Wait this long after boot before the first attempt. */
export const WORKBUDDY_CHECKIN_DELAY_MS = 30_000

/** How often a long-running host re-checks the date. */
export const WORKBUDDY_CHECKIN_TICK_MS = 150 * 60 * 1000

/** Do not retry a failed run more often than this. */
export const WORKBUDDY_CHECKIN_RETRY_MS = 60 * 60 * 1000

/** Default document. On by default, like the channel pack's check-in. */
export const WORKBUDDY_CHECKIN_DEFAULT = Object.freeze({
  enabled: true,
  lastDate: '',
  lastResult: '',
  lastAt: 0,
})

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

/** The check-in day in UTC+8, which is the day the upstream bills by. */
export function workbuddyCheckinDate(now = Date.now()) {
  return new Date(now + 8 * 60 * 60 * 1000).toISOString().slice(0, 10)
}

/** Normalize a stored document. Only an explicit `false` turns the switch off. */
export function sanitizeWorkBuddyCheckin(raw) {
  const record = raw !== null && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
  const at = value => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0)
  return {
    enabled: record.enabled !== false,
    lastDate: typeof record.lastDate === 'string' && DATE_RE.test(record.lastDate) ? record.lastDate : '',
    lastResult: typeof record.lastResult === 'string' ? record.lastResult.slice(0, 200) : '',
    lastAt: at(record.lastAt),
  }
}

/**
 * Build the executor.
 *
 * `run()` is injected and must answer `{ ok, text, coversToday }`: the
 * scheduler owns timing and the record, the caller owns the protocol.
 */
export function createWorkBuddyCheckin({
  read,
  write,
  run,
  now = () => Date.now(),
  delayMs = WORKBUDDY_CHECKIN_DELAY_MS,
  tickMs = WORKBUDDY_CHECKIN_TICK_MS,
  retryMs = WORKBUDDY_CHECKIN_RETRY_MS,
  warn = () => {},
  schedule = (fn, ms) => {
    const timer = setTimeout(fn, ms)
    timer.unref?.()
    return { cancel: () => clearTimeout(timer) }
  },
  scheduleTick = (fn, ms) => {
    const timer = setInterval(fn, ms)
    timer.unref?.()
    return { cancel: () => clearInterval(timer) }
  },
} = {}) {
  let doc = sanitizeWorkBuddyCheckin(read())
  let running = false
  let inflight = null
  let first = null
  let tick = null
  let lastAttemptAt = doc.lastAt

  const today = () => workbuddyCheckinDate(now())

  function state() {
    return {
      enabled: doc.enabled,
      lastDate: doc.lastDate,
      lastResult: doc.lastResult,
      lastAt: doc.lastAt,
      ranToday: doc.lastDate !== '' && doc.lastDate === today(),
      running,
    }
  }

  function persist(next) {
    doc = sanitizeWorkBuddyCheckin(next)
    try {
      write(doc)
    } catch (error) {
      warn(`our-free-model: 写入 WorkBuddy 签到记录失败：${String(error?.message ?? error)}`)
    }
  }

  async function performRun() {
    lastAttemptAt = now()
    const day = today()
    let outcome
    try {
      outcome = await run()
    } catch (error) {
      outcome = { ok: false, text: String(error?.message ?? error), coversToday: false }
    }
    persist({
      ...doc,
      lastDate: outcome?.coversToday === true ? day : doc.lastDate,
      lastResult: String(outcome?.text ?? '').slice(0, 200),
      lastAt: now(),
    })
    if (outcome?.ok !== true) warn(`our-free-model: WorkBuddy 签到未完成：${doc.lastResult}`)
  }

  function runIfDue() {
    if (inflight !== null) return inflight
    if (!doc.enabled) return Promise.resolve()
    if (doc.lastDate !== '' && doc.lastDate === today()) return Promise.resolve()
    running = true
    inflight = performRun().catch(error => {
      warn(`our-free-model: WorkBuddy 签到异常：${String(error?.message ?? error)}`)
    }).finally(() => {
      running = false
      inflight = null
    })
    return inflight
  }

  return {
    state,
    runIfDue,
    /** Record a claim made by hand, so the scheduler does not claim twice. */
    noteClaimed(text) {
      persist({ ...doc, lastDate: today(), lastResult: String(text ?? '').slice(0, 200), lastAt: now() })
      return state()
    },
    async setEnabled(enabled) {
      persist({ ...doc, enabled: enabled === true })
      if (enabled === true) void runIfDue()
      return state()
    },
    start() {
      if (first !== null || tick !== null) return
      if (delayMs <= 0) void runIfDue()
      else first = schedule(() => { first = null; void runIfDue() }, delayMs)
      // A host can stay up for days: boot covers only the first run of the day.
      if (tickMs > 0) {
        tick = scheduleTick(() => {
          if (doc.lastDate !== '' && doc.lastDate === today()) return
          const attemptedToday = lastAttemptAt > 0 && workbuddyCheckinDate(lastAttemptAt) === today()
          if (attemptedToday && now() - lastAttemptAt < retryMs) return
          void runIfDue()
        }, tickMs)
      }
    },
    stop() {
      first?.cancel()
      first = null
      tick?.cancel()
      tick = null
    },
  }
}
