/**
 * Native WorkBuddy channel: local credential discovery plus the upstream wire.
 *
 * The account is the one the WorkBuddy desktop app has already signed in on
 * this machine. The app writes `*.info` documents under its own
 * `CodeBuddyExtension/Data/Public/auth` directory (both builds use it), and the
 * access token in that document is the credential this module uses.
 *
 * ## What is deliberately not implemented yet
 *
 * The app seals `accessToken` / `refreshToken` inside a `$wbEncrypted` envelope
 * on current builds; opening it needs a key the app hands out only while it is
 * running. This module opens plain documents and reports sealed ones with a
 * distinct error so the user is told to use a build that still writes plain
 * text, instead of being told to sign in again (which cannot help).
 *
 * ## Why the body is rewritten
 *
 * The upstream is OpenAI-chat shaped but rejects three things the harness
 * naturally sends: a non-streaming body, the `developer` role, and a
 * `tool_choice` object. It also fingerprints some client banner text in system
 * and assistant messages. `prepareWorkBuddyBody` applies the same rules the
 * dsh-xdpool implementation measured, and the region-only rules run once the
 * credential (and therefore the gateway) is known.
 *
 * @module src/workbuddy
 */

import { createHash, randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { readdir, readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { encryptedFieldOpener, isEncryptedFieldWrapper } from './workbuddy-at-rest.js'

/** Provider id of the China build. */
export const WORKBUDDY_PROVIDER = 'workbuddy'

/** Provider id of the international build. */
export const WORKBUDDY_GLOBAL_PROVIDER = 'workbuddy-ai'

/** Both builds are one channel with two provider ids, as Qoder's are. */
export const WORKBUDDY_PROVIDERS = Object.freeze([WORKBUDDY_PROVIDER, WORKBUDDY_GLOBAL_PROVIDER])

/** Whether a provider id belongs to this channel. */
export function isWorkBuddyProvider(id) {
  return WORKBUDDY_PROVIDERS.includes(id)
}

/** The realm a provider id serves; an unknown id means the China build. */
export function workbuddyProviderRealm(id) {
  return id === WORKBUDDY_GLOBAL_PROVIDER ? 'global' : 'cn'
}

/** The live sign-in file the desktop app writes. */
export const WORKBUDDY_LIVE_FILENAME = 'workbuddy-desktop.info'

/** Override for the auth file or its directory. */
export const WORKBUDDY_AUTH_FILE_ENV = 'WORKBUDDY_AUTH_FILE'

/** CN and international chat origins. */
const CN_CHAT_BASE = 'https://copilot.tencent.com'
const GLOBAL_CHAT_BASE = 'https://www.workbuddy.ai'
const GLOBAL_CODEBUDDY_BASE = 'https://www.codebuddy.ai'

/** Model catalog paths, one per gateway family. */
const CN_MODELS_PATH = '/v2/enterprises/personal/models'
const GLOBAL_CONFIG_PATH = '/v3/config'

/** Chat and refresh paths. */
const CHAT_PATH = '/v2/chat/completions'
const REFRESH_PATH = '/v2/plugin/auth/token/refresh'

/** Desktop/CLI user agents the gateways answer. */
const CLIENT_UA = 'CLI/2.63.2 CodeBuddy/2.63.2'
const DESKTOP_UA = 'WorkBuddy/5.5.2'

/** Refresh this long before the stored expiry. */
const REFRESH_MARGIN_MS = 5 * 60 * 1000

/** Error code for a sealed credential this build cannot open. */
export const WORKBUDDY_ENCRYPTED_CODE = 'WORKBUDDY_ENCRYPTED'

/** A credential parsed from the desktop app's sign-in document. */
export function isWorkBuddyCredential(value) {
  return value !== null && typeof value === 'object'
    && typeof value.accessToken === 'string' && value.accessToken !== ''
}

/** Normalize an expiry that may arrive in seconds or milliseconds. */
function expiryToMs(value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return 0
  return value > 1e12 ? value : value * 1000
}

function optionalString(value) {
  return typeof value === 'string' && value !== '' ? value : undefined
}

/** Platform-default directories holding the desktop app's auth files. */
export function defaultAuthDirs(platform = process.platform, home = homedir(), env = process.env) {
  if (platform === 'darwin') {
    return [join(home, 'Library', 'Application Support', 'CodeBuddyExtension', 'Data', 'Public', 'auth')]
  }
  if (platform === 'win32') {
    const local = optionalString(env['LOCALAPPDATA']) ?? join(home, 'AppData', 'Local')
    const roaming = optionalString(env['APPDATA']) ?? join(home, 'AppData', 'Roaming')
    return [
      join(local, 'CodeBuddyExtension', 'Data', 'Public', 'auth'),
      join(roaming, 'CodeBuddyExtension', 'Data', 'Public', 'auth'),
    ]
  }
  if (platform === 'linux') {
    const config = optionalString(env['XDG_CONFIG_HOME']) ?? join(home, '.config')
    return [join(config, 'CodeBuddyExtension', 'Data', 'Public', 'auth')]
  }
  return []
}

/** Every directory to scan, in probe order. */
export function candidateAuthDirs(env = process.env) {
  const dirs = []
  const override = optionalString(env[WORKBUDDY_AUTH_FILE_ENV])
  if (override !== undefined) {
    dirs.push(override.toLowerCase().endsWith('.info') ? resolve(override, '..') : override)
  }
  dirs.push(...defaultAuthDirs(process.platform, homedir(), env))
  return dirs
}

/**
 * Parse one auth document.
 *
 * Accepts the nested desktop shape `{ auth, account }` and the flat panel
 * shape. Returns null when the document carries no usable token; throws a
 * coded error when the token is sealed and this build cannot open it.
 */
/** Read a string field that may be plain or sealed under an at-rest envelope. */
function decryptableString(value, decrypt) {
  if (typeof value === 'string') return { value, encrypted: false, failed: false }
  if (isEncryptedFieldWrapper(value)) {
    if (decrypt === undefined) return { value: '', encrypted: true, failed: true }
    try {
      return { value: decrypt(value), encrypted: true, failed: false }
    } catch {
      return { value: '', encrypted: true, failed: true }
    }
  }
  return { value: '', encrypted: false, failed: false }
}

export function parseWorkBuddyAuth(text, sourcePath = '', decrypt) {
  let parsed
  try {
    parsed = JSON.parse(text)
  } catch {
    return null
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return null
  const document = parsed
  const auth = document.auth !== null && typeof document.auth === 'object' ? document.auth : document
  const account = document.account !== null && typeof document.account === 'object' ? document.account : document

  const access = decryptableString(auth.accessToken, decrypt)
  if (access.encrypted && access.failed) {
    throw Object.assign(
      new Error(`workbuddy: ${sourcePath || 'the sign-in document'} holds an encrypted access token this build cannot open`),
      { code: WORKBUDDY_ENCRYPTED_CODE },
    )
  }
  if (access.value === '') return null
  const refreshExpiresAtMs = expiryToMs(auth.refreshExpiresAt)
  if (refreshExpiresAtMs > 0 && refreshExpiresAtMs < Date.now()) return null
  return {
    accessToken: access.value,
    refreshToken: decryptableString(auth.refreshToken, decrypt).value || '',
    expiresAtMs: expiryToMs(auth.expiresAt),
    refreshExpiresAtMs,
    lastRefreshAtMs: expiryToMs(auth.lastRefreshTime),
    nickname: optionalString(decryptableString(account.nickname, decrypt).value),
    uin: optionalString(account.uin),
    uid: optionalString(account.uid),
    enterpriseId: optionalString(account.enterpriseId),
    domain: typeof auth.domain === 'string' ? auth.domain : '',
    sourcePath,
  }
}

/** `cn` or `global`, from the sign-in domain. */
export function workbuddyRegion(credential) {
  const domain = typeof credential?.domain === 'string' ? credential.domain.trim().toLowerCase() : ''
  return domain === 'workbuddy.ai' || domain.endsWith('.workbuddy.ai')
    || domain === 'workbuddy.cc' || domain.endsWith('.workbuddy.cc')
    || domain === 'codebuddy.ai' || domain.endsWith('.codebuddy.ai')
    ? 'global'
    : 'cn'
}

/** Chat origin for one credential; international brands do not interchange. */
export function workbuddyBase(credential) {
  if (workbuddyRegion(credential) === 'cn') return CN_CHAT_BASE
  const domain = credential.domain.trim().toLowerCase()
  return domain === 'codebuddy.ai' || domain.endsWith('.codebuddy.ai')
    ? GLOBAL_CODEBUDDY_BASE
    : GLOBAL_CHAT_BASE
}

/** The chat endpoint. */
export function workbuddyChatUrl(credential) {
  return `${workbuddyBase(credential)}${CHAT_PATH}`
}

/** The model-listing endpoint. */
export function workbuddyModelsUrl(credential) {
  return workbuddyRegion(credential) === 'cn'
    ? `${workbuddyBase(credential)}${CN_MODELS_PATH}`
    : `${workbuddyBase(credential)}${GLOBAL_CONFIG_PATH}`
}

function originOf(credential) {
  return workbuddyRegion(credential) === 'global'
    ? workbuddyBase(credential)
    : 'https://www.codebuddy.cn'
}

/** Headers shared by the listing and chat calls. */
export function workbuddyCommonHeaders(credential) {
  const headers = {
    accept: 'application/json, text/plain, */*',
    'x-requested-with': 'XMLHttpRequest',
    origin: originOf(credential),
    referer: `${originOf(credential)}/`,
    'user-agent': CLIENT_UA,
    authorization: `Bearer ${credential.accessToken}`,
    'x-product': 'SaaS',
  }
  if (typeof credential.uid === 'string' && credential.uid !== '') headers['x-user-id'] = credential.uid
  else headers['x-no-user-id'] = '1'
  if (typeof credential.enterpriseId === 'string' && credential.enterpriseId !== '') {
    headers['x-enterprise-id'] = credential.enterpriseId
  } else {
    headers['x-no-enterprise-id'] = '1'
  }
  // The desktop client names its sign-in domain. China builds carry
  // `www.workbuddy.cn` here too, so this is not global-only. An empty domain
  // sends no such header: the field names a domain, not its absence.
  if (optionalString(credential.domain) !== undefined) headers['x-domain'] = credential.domain
  return headers
}

/** Listing headers for the international `/v3/config` call. */
export function workbuddyCatalogHeaders(credential) {
  if (workbuddyRegion(credential) === 'cn') return workbuddyCommonHeaders(credential)
  const headers = {
    authorization: `Bearer ${credential.accessToken}`,
    accept: 'application/json',
    'x-product': 'SaaS',
    'x-requested-with': 'XMLHttpRequest',
    'user-agent': DESKTOP_UA,
  }
  if (typeof credential.uid === 'string' && credential.uid !== '') headers['x-user-id'] = credential.uid
  if (typeof credential.domain === 'string' && credential.domain !== '') headers['x-domain'] = credential.domain
  return headers
}

function conversationIdentityOf(conversationKey) {
  const base = typeof conversationKey === 'string' && conversationKey !== '' ? conversationKey : randomUUID()
  const hash = suffix => createHash('sha256').update(`conversation:${suffix}:${base}`).digest('hex')
  const asUuid = hex => `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`
  return {
    conversationId: asUuid(hash('id')),
    conversationRequestId: asUuid(hash('request')),
    acpConnectionId: asUuid(hash('acp')),
  }
}

/** Full header set for one chat completion. */
export function workbuddyChatHeaders(credential, conversationKey) {
  const identity = conversationIdentityOf(conversationKey)
  return {
    ...workbuddyCommonHeaders(credential),
    'content-type': 'application/json',
    'x-ide-name': 'WorkBuddy',
    'x-ide-type': 'WorkBuddy',
    'x-ide-version': '5.5.6',
    'x-conversation-id': identity.conversationId,
    'x-conversation-request-id': identity.conversationRequestId,
    'acp-connection-id': identity.acpConnectionId,
    'x-conversation-message-id': randomUUID(),
    'x-request-id': randomUUID(),
    'x-agent-intent': 'craft',
    'x-agent-purpose': 'conversation',
    'x-private-data': 'true',
    'x-codebuddy-request': '1',
  }
}

/** Client fingerprints the gateway rejects inside system/assistant content. */
const BANNED_PHRASES = [
  [/powered by DeepSeek Harness/gi, 'running on DeepSeek Harness'],
  [/DeepSeek Harness Web GUI/gi, 'DeepSeek Harness web interface'],
  [/Relative paths resolve from the workspace root/gi, 'Relative paths are resolved against the workspace root'],
  [
    /You are a coding agent running in the Codex CLI, a terminal-based coding assistant/gi,
    'You are a coding agent running in this environment, a terminal-based coding assistant',
  ],
  [/You are a coding agent running in the Codex CLI/gi, 'You are a coding agent running in this environment'],
  [/Codex CLI is an open source project led by OpenAI/gi, 'This coding agent is an open source project'],
]

function sanitizeText(value) {
  let out = value
  for (const [pattern, replacement] of BANNED_PHRASES) {
    out = out.replace(new RegExp(pattern.source, pattern.flags), replacement)
  }
  return out
}

function sanitizeContent(content) {
  if (typeof content === 'string') return sanitizeText(content)
  if (!Array.isArray(content)) return content
  let changed = false
  const next = content.map(block => {
    if (block === null || typeof block !== 'object' || Array.isArray(block)) return block
    if (typeof block.text !== 'string') return block
    const cleaned = sanitizeText(block.text)
    if (cleaned === block.text) return block
    changed = true
    return { ...block, text: cleaned }
  })
  return changed ? next : content
}

/** Flatten `tool_choice` to the string form the upstream accepts. */
function normalizeToolChoice(body) {
  const choice = body.tool_choice
  if (typeof choice === 'string') {
    if (choice.trim().toLowerCase() === 'none') {
      delete body.tool_choice
      delete body.tools
      delete body.functions
    }
    return
  }
  if (choice === null || typeof choice !== 'object' || Array.isArray(choice)) return
  const type = typeof choice.type === 'string' ? choice.type.trim().toLowerCase() : ''
  if (type === 'none') {
    delete body.tool_choice
    delete body.tools
    delete body.functions
  } else if (type === 'auto' || type === 'required') {
    body.tool_choice = type
  } else if (type === 'function') {
    const fn = choice.function !== null && typeof choice.function === 'object' ? choice.function : {}
    const name = typeof fn.name === 'string' ? fn.name : typeof choice.name === 'string' ? choice.name : ''
    body.tool_choice = name.trim() !== '' ? name.trim() : 'auto'
  } else {
    delete body.tool_choice
  }
}

/**
 * Rewrite one serialized chat body for the upstream.
 *
 * Region rules: the international gateway rejects a conversation whose first
 * message is not `system`, and neither gateway accepts `reasoning_effort: "off"`.
 */
export function prepareWorkBuddyBody(raw, region = 'cn') {
  let body
  try {
    body = typeof raw === 'string' ? JSON.parse(raw) : raw
  } catch {
    return raw
  }
  if (body === null || typeof body !== 'object' || Array.isArray(body)) return raw
  body.stream = true
  const options = body.stream_options !== null && typeof body.stream_options === 'object' && !Array.isArray(body.stream_options)
    ? body.stream_options
    : {}
  options.include_usage = true
  body.stream_options = options
  if (body.reasoning_effort === 'off') delete body.reasoning_effort
  if (Array.isArray(body.messages)) {
    for (const message of body.messages) {
      if (message === null || typeof message !== 'object' || Array.isArray(message)) continue
      if (message.role === 'developer') message.role = 'system'
      if (message.role === 'system' || message.role === 'assistant') {
        message.content = sanitizeContent(message.content)
      }
    }
    if (region === 'global') {
      const first = body.messages[0]
      const leadingSystem = first !== null && typeof first === 'object' && !Array.isArray(first) && first.role === 'system'
      if (!leadingSystem) body.messages.unshift({ role: 'system', content: 'You are a helpful assistant.' })
    }
  }
  normalizeToolChoice(body)
  return typeof raw === 'string' ? JSON.stringify(body) : body
}

/** Read one credential file; null for anything unusable. */
async function readCredentialFile(path) {
  let text
  try {
    text = await readFile(path, 'utf8')
  } catch {
    return null
  }
  try {
    return parseWorkBuddyAuth(text, path)
  } catch {
    return null
  }
}

/** Stable id for one account, keyed on the billing identity. */
export function accountIdFor(credential) {
  const stable = credential.uin ?? credential.uid ?? credential.nickname ?? 'unknown'
  return createHash('sha256').update(`workbuddy\0${stable}`).digest('hex').slice(0, 16)
}

export function accountLabelFor(credential) {
  const name = credential.nickname ?? 'WorkBuddy'
  const discriminator = (credential.uid ?? credential.uin ?? '').slice(0, 8)
  return discriminator === '' ? name : `${name}#${discriminator}`
}

/**
 * Credentials the user added in the browser, beyond the desktop app's file.
 *
 * The pool is read and written by the host boundary (see index.js), because
 * this module has no opinion about where settings live. Without a pool the
 * channel keeps its original behaviour: the `.info` file is the only source.
 *
 * @type {{read: () => object[], save: (credential: object) => void} | null}
 */
let workbuddyAccountPool = null

/** Install (or remove) the added-account pool. */
export function setWorkBuddyAccountPool(pool) {
  workbuddyAccountPool = pool ?? null
}

async function authFilesIn(dir) {
  let entries
  try {
    entries = await readdir(dir)
  } catch {
    return []
  }
  return entries.filter(name => name.endsWith('.info')).sort().map(name => join(dir, name))
}

/** Which of two credentials for the same account to keep. */
function isFresher(candidate, incumbent) {
  const candidateLive = basename(candidate.sourcePath) === WORKBUDDY_LIVE_FILENAME && existsSync(candidate.sourcePath)
  const incumbentLive = basename(incumbent.sourcePath) === WORKBUDDY_LIVE_FILENAME && existsSync(incumbent.sourcePath)
  if (candidateLive !== incumbentLive) return candidateLive
  const candidateAt = candidate.lastRefreshAtMs ?? 0
  const incumbentAt = incumbent.lastRefreshAtMs ?? 0
  if (candidateAt !== incumbentAt) return candidateAt > incumbentAt
  return candidate.expiresAtMs > incumbent.expiresAtMs
}

/**
 * Discover every usable account, freshest first.
 *
 * @returns {Promise<{accounts: Array<object>, sealed: number, dirs: string[]}>}
 */
export async function discoverWorkBuddyAccounts({ env = process.env, authDirs, allowEncrypted = true } = {}) {
  const dirs = authDirs ?? candidateAuthDirs(env)
  const byAccount = new Map()
  let sealed = 0
  if (workbuddyAccountPool !== null) {
    let stored = []
    try { stored = [...workbuddyAccountPool.read()] } catch { stored = [] }
    for (const credential of stored) {
      if (!isWorkBuddyCredential(credential)) continue
      const id = typeof credential.id === 'string' && credential.id !== '' ? credential.id : accountIdFor(credential)
      const label = typeof credential.label === 'string' && credential.label !== '' ? credential.label : accountLabelFor(credential)
      byAccount.set(id, { ...credential, id, label })
    }
  }
  let openerPromise
  const openerFor = text => {
    if (!allowEncrypted || !text.includes('"$wbEncrypted"')) return Promise.resolve(undefined)
    // One key sweep per scan, and only when a document actually carries a
    // sealed field: plain-string builds must not spawn the app at all.
    openerPromise ??= encryptedFieldOpener().catch(() => undefined)
    return openerPromise
  }
  for (const dir of dirs) {
    for (const path of await authFilesIn(dir)) {
      let text
      try {
        text = await readFile(path, 'utf8')
      } catch {
        continue
      }
      let credential
      try {
        credential = parseWorkBuddyAuth(text, path, await openerFor(text))
      } catch (error) {
        if (error?.code === WORKBUDDY_ENCRYPTED_CODE) sealed += 1
        continue
      }
      if (credential === null) continue
      const id = accountIdFor(credential)
      const incumbent = byAccount.get(id)
      if (incumbent === undefined || isFresher(credential, incumbent)) {
        byAccount.set(id, { ...credential, id, label: accountLabelFor(credential) })
      }
    }
  }
  const accounts = [...byAccount.values()].sort((a, b) => {
    if ((a.lastRefreshAtMs ?? 0) !== (b.lastRefreshAtMs ?? 0)) return (b.lastRefreshAtMs ?? 0) - (a.lastRefreshAtMs ?? 0)
    return b.expiresAtMs - a.expiresAtMs
  })
  return { accounts, sealed, dirs }
}

/** Refresh one credential through the upstream grant; returns the merged record. */
export async function refreshWorkBuddyCredential(credential, { fetch: fetchImpl = fetch, signal } = {}) {
  if (typeof credential.refreshToken !== 'string' || credential.refreshToken === '') {
    throw new Error('workbuddy: the sign-in document carries no refresh token')
  }
  const headers = {
    ...workbuddyCommonHeaders(credential),
    'x-refresh-token': credential.refreshToken,
    'x-auth-refresh-source': 'workbuddy',
  }
  if (typeof credential.enterpriseId === 'string' && credential.enterpriseId !== '') {
    headers['x-enterprise-id'] = credential.enterpriseId
  }
  const response = await fetchImpl(`${workbuddyBase(credential)}${REFRESH_PATH}`, {
    method: 'POST',
    headers,
    ...(signal === undefined ? {} : { signal }),
  })
  const text = await response.text().catch(() => '')
  let payload = null
  try { payload = JSON.parse(text) } catch {}
  if (!response.ok || payload === null || payload.code !== 0) {
    throw new Error(`workbuddy: token refresh failed (${response.status}): ${String(payload?.msg ?? text).slice(0, 200)}`)
  }
  const data = payload.data !== null && typeof payload.data === 'object' ? payload.data : {}
  if (typeof data.accessToken !== 'string' || data.accessToken === '') {
    throw new Error('workbuddy: token refresh returned no access token; sign in again in the WorkBuddy app')
  }
  return {
    ...credential,
    accessToken: data.accessToken,
    ...(typeof data.refreshToken === 'string' && data.refreshToken !== '' ? { refreshToken: data.refreshToken } : {}),
    ...(typeof data.expiresIn === 'number' && data.expiresIn > 0
      ? { expiresAtMs: Date.now() + data.expiresIn * 1000 }
      : {}),
    ...(typeof data.domain === 'string' && data.domain !== '' ? { domain: data.domain } : {}),
    lastRefreshAtMs: Date.now(),
  }
}

/**
 * Load the account that should serve this request.
 *
 * Refreshes a token that is expired or about to expire. Returns an error object
 * rather than throwing so the caller can show a precise reason in the picker.
 *
 * @returns {Promise<{credential: object, accountId: string, label: string} | {error: string}>}
 */
export async function loadWorkBuddyCredential({ env = process.env, authDirs, fetch: fetchImpl = fetch, signal, realm } = {}) {
  const found = await discoverWorkBuddyAccounts({ env, authDirs })
  // Each provider card serves one build. An account signs in to one build, and
  // a China token cannot answer the international gateway, so filtering here is
  // what keeps the two cards from borrowing each other's account.
  const candidates = realm === 'cn' || realm === 'global'
    ? found.accounts.filter(account => workbuddyRegion(account) === realm)
    : found.accounts
  if (candidates.length === 0) {
    const edition = realm === 'global' ? '国际版' : realm === 'cn' ? '国内版' : ''
    return {
      error: found.sealed > 0
        ? `WorkBuddy ${edition}的登录文件是加密的（${found.sealed} 个），但没能从桌面 App 取到解密密钥；请确认 WorkBuddy 已安装并能正常启动，或用 WORKBUDDY_APP_EXECUTABLE 指向它的可执行文件。`
        : found.accounts.length > 0
          ? `还没有 WorkBuddy ${edition}账号；在该卡片的「登录 WorkBuddy」里登录后添加。`
          : `找不到 WorkBuddy ${edition}账号；点该卡片的「登录 WorkBuddy」添加，或在 WorkBuddy 桌面 App 里登录，或设置 WORKBUDDY_AUTH_FILE 指向 .info 文件。`,
    }
  }
  let credential = candidates[0]
  const expiring = credential.expiresAtMs > 0 && credential.expiresAtMs - REFRESH_MARGIN_MS <= Date.now()
  if (expiring && credential.refreshToken !== '') {
    try {
      const refreshed = await refreshWorkBuddyCredential(credential, { fetch: fetchImpl, signal })
      credential = refreshed
      if (workbuddyAccountPool !== null && credential.source === 'login') {
        try { workbuddyAccountPool.save(credential) } catch { /* the in-memory token still works */ }
      }
    } catch (error) {
      if (credential.expiresAtMs > Date.now()) {
        // The stored token still works; a failed early refresh is not fatal.
      } else {
        return { error: String(error?.message ?? error) }
      }
    }
  }
  return { credential, accountId: credential.id, label: credential.label }
}

/**
 * Fetch model ids from the gateway.
 *
 * CN answers `{ data: { models, agents } }`; the international `/v3/config`
 * answers the same entry shape. Returns null when the listing cannot be read,
 * so the caller keeps whatever roster it already had.
 */
export async function fetchWorkBuddyModels(credential, { fetch: fetchImpl = fetch, signal, timeoutMs = 15_000 } = {}) {
  const url = workbuddyModelsUrl(credential)
  if (url === null) return null
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  timer.unref?.()
  const onAbort = () => controller.abort()
  signal?.addEventListener('abort', onAbort, { once: true })
  try {
    const response = await fetchImpl(url, {
      headers: workbuddyCatalogHeaders(credential),
      redirect: 'error',
      signal: controller.signal,
    })
    if (!response.ok) return null
    const payload = await response.json().catch(() => null)
    const data = payload?.data !== null && typeof payload?.data === 'object' ? payload.data : {}
    const rows = Array.isArray(data.models) ? data.models : []
    const ids = []
    const seen = new Set()
    for (const row of rows) {
      const id = row !== null && typeof row === 'object' && typeof row.id === 'string' ? row.id.trim() : ''
      if (id === '' || seen.has(id)) continue
      seen.add(id)
      ids.push(id)
    }
    return ids.length === 0 ? null : ids
  } catch {
    return null
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener?.('abort', onAbort)
  }
}
