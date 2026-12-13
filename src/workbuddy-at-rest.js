/**
 * WorkBuddy desktop at-rest credential decryption.
 *
 * From 5.6.0 the desktop app stopped writing `auth.accessToken` as a plain
 * string. It writes `{ "$wbEncrypted": 1, "envelope": "<base64 JSON>" }`, where
 * the envelope is `{ suite, keyId, nonce, authTag, ciphertext }` for AES-256-GCM
 * with a 12-byte nonce, a 16-byte tag, and a transcript over the scheme and
 * framing as authenticated data.
 *
 * The field key is not a user secret: it is a build-time value compiled into
 * the app's own Electron native module (`electron_browser_workbuddy_storage`).
 * This module asks the installed app for that value by running its binary as
 * plain Node (`ELECTRON_RUN_AS_NODE=1`) and calling the binding, so no
 * build-specific constant is copied here. The derived key is cached in memory
 * for the process lifetime and never written to disk.
 *
 * Ported from dsh-xdpool's `src/at-rest.ts` (MIT, Copyright (c) 2026 XDTrees),
 * which itself credits the reference probe of the vendor format. The framing,
 * key derivation and key-id check are kept byte-identical; the executable
 * discovery is narrowed to the env override plus the well-known install
 * locations, because this module must not scan unrelated products.
 *
 * @module src/workbuddy-at-rest
 */

import { execFile, execFileSync } from 'node:child_process'
import { createDecipheriv, createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

/** Env override pointing at the WorkBuddy desktop executable. */
export const WORKBUDDY_APP_EXECUTABLE_ENV = 'WORKBUDDY_APP_EXECUTABLE'

const KEY_FETCH_TIMEOUT_MS = 30_000
const KEY_FAILURE_BACKOFF_MS = 60_000

const APP_EXECUTABLE_NAMES = ['WorkBuddy.exe', 'WorkBuddyAI.exe']
const MACOS_APP_BUNDLE_NAMES = ['WorkBuddy.app', 'WorkBuddy AI.app']
const APP_BUNDLE_IDENTIFIER_PREFIXES = ['com.workbuddy', 'com.tencent.workbuddy']

const FRAMING_FIELD = 2
const AAD_DOMAIN = Buffer.from('WB-AAD\0', 'ascii')
const SYMMETRIC_SCHEME = 'sym-v1'

function encodeUint32(value) {
  const bytes = Buffer.allocUnsafe(4)
  bytes.writeUInt32BE(value)
  return bytes
}

function encodeLengthPrefixed(value) {
  const bytes = Buffer.from(value, 'utf8')
  return Buffer.concat([encodeUint32(bytes.length), bytes])
}

/** AAD for one `sym-v1` FIELD-framed envelope. */
function fieldAad(keyId, suite, scheme = SYMMETRIC_SCHEME) {
  if (!/^[0-9a-f]{16}$/u.test(keyId)) throw new Error('workbuddy: envelope keyId is malformed')
  return Buffer.concat([
    AAD_DOMAIN,
    Buffer.from([1]),
    encodeLengthPrefixed('WBEV1'),
    encodeLengthPrefixed(scheme),
    encodeUint32(suite),
    encodeLengthPrefixed(keyId),
    Buffer.from([FRAMING_FIELD]),
    Buffer.from([0]),
    Buffer.from([0]),
  ])
}

/** Whether a value is the app's encrypted-field wrapper. */
export function isEncryptedFieldWrapper(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const keys = Object.keys(value).sort()
  return keys.length === 2 && keys[0] === '$wbEncrypted' && keys[1] === 'envelope'
    && value.$wbEncrypted === 1 && typeof value.envelope === 'string'
}

/** The key id an envelope demands, or undefined when it cannot be read. */
export function encryptedFieldKeyId(field) {
  try {
    const record = JSON.parse(Buffer.from(field.envelope, 'base64').toString('utf8'))
    return typeof record?.keyId === 'string' ? record.keyId : undefined
  } catch {
    return undefined
  }
}

/** The at-rest key id for a derived 32-byte key. */
export function deriveAtRestKeyId(key) {
  return createHash('sha256').update(key).digest('hex').slice(0, 16)
}

/** Derive the 32-byte field key from the app's key payload JSON. */
export function deriveAtRestKey(payloadJson) {
  let payload
  try { payload = JSON.parse(payloadJson) } catch { throw new Error('workbuddy: at-rest key payload is not valid JSON') }
  if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error('workbuddy: at-rest key payload is not an object')
  }
  const secret = payload.atRestSecretKey
  if (typeof secret !== 'string' || secret === '') throw new Error('workbuddy: at-rest key payload carries no atRestSecretKey')
  return createHash('sha256').update(secret, 'utf8').digest()
}

/** Open one encrypted field with a derived key. */
export function openEncryptedField(field, key) {
  let envelope
  try { envelope = JSON.parse(Buffer.from(field.envelope, 'base64').toString('utf8')) } catch {
    throw new Error('workbuddy: encrypted field envelope is not valid JSON')
  }
  if (envelope === null || typeof envelope !== 'object' || Array.isArray(envelope)) {
    throw new Error('workbuddy: encrypted field envelope is not an object')
  }
  const { suite, keyId, nonce, authTag, ciphertext } = envelope
  if (typeof suite !== 'number' || typeof keyId !== 'string') {
    throw new Error('workbuddy: encrypted field envelope is missing suite or keyId')
  }
  if (typeof nonce !== 'string' || typeof authTag !== 'string' || typeof ciphertext !== 'string') {
    throw new Error('workbuddy: encrypted field envelope is missing nonce, authTag or ciphertext')
  }
  const expected = deriveAtRestKeyId(key)
  if (keyId !== expected) {
    throw new Error(`workbuddy: encrypted field belongs to key ${keyId}, not the available key ${expected}`)
  }
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(nonce, 'base64'), { authTagLength: 16 })
  decipher.setAAD(fieldAad(keyId, suite))
  decipher.setAuthTag(Buffer.from(authTag, 'base64'))
  return Buffer.concat([decipher.update(Buffer.from(ciphertext, 'base64')), decipher.final()]).toString('utf8')
}

function macosBundleExecutable(bundle) {
  try {
    const plist = readFileSync(join(bundle, 'Contents', 'Info.plist'), 'utf8')
    const name = /<key>\s*CFBundleExecutable\s*<\/key>\s*<string>([^<]*)<\/string>/u.exec(plist)?.[1]?.trim()
    return name === undefined || name === '' ? undefined : join(bundle, 'Contents', 'MacOS', name)
  } catch {
    return undefined
  }
}

function isWorkBuddyBundle(bundle) {
  try {
    const plist = readFileSync(join(bundle, 'Contents', 'Info.plist'), 'utf8')
    const identifier = /<key>\s*CFBundleIdentifier\s*<\/key>\s*<string>([^<]*)<\/string>/u.exec(plist)?.[1]?.trim().toLowerCase()
    if (identifier === undefined || identifier === '') return false
    return APP_BUNDLE_IDENTIFIER_PREFIXES.some(prefix => identifier === prefix || identifier.startsWith(`${prefix}.`))
  } catch {
    return false
  }
}

/** Windows candidates: env override, well-known folders, then InstallLocation. */
function windowsCandidates(env) {
  const out = []
  const roots = new Set()
  for (const key of ['ProgramFiles', 'ProgramW6432', 'ProgramFiles(x86)', 'LOCALAPPDATA']) {
    const value = typeof env[key] === 'string' ? env[key].trim() : ''
    if (value !== '') roots.add(value)
  }
  for (let code = 67; code <= 90; code += 1) {
    const drive = `${String.fromCharCode(code)}:\\`
    try { if (!existsSync(drive)) continue } catch { continue }
    roots.add(drive)
    roots.add(join(drive, 'Program Files'))
    roots.add(join(drive, 'Program Files (x86)'))
  }
  for (const root of roots) {
    for (const name of APP_EXECUTABLE_NAMES) {
      out.push(join(root, 'WorkBuddy', name))
      out.push(join(root, 'WorkBuddy AI', name))
      out.push(join(root, 'Programs', 'WorkBuddy', name))
      out.push(join(root, 'Programs', 'WorkBuddy AI', name))
    }
  }
  // The uninstall entry carries an InstallLocation / DisplayIcon on most builds.
  for (const hive of ['HKCU', 'HKLM']) {
    try {
      const listing = execFileSync('reg', ['query', `${hive}\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall`, '/s', '/v', 'DisplayName'], {
        encoding: 'utf8', timeout: 10_000, windowsHide: true, maxBuffer: 8 * 1024 * 1024,
      })
      const keys = listing.split(/\r?\n(?=HKEY_)/u).filter(block => /WorkBuddy|CodeBuddy/iu.test(block))
      for (const block of keys) {
        const keyPath = /^(HKEY_[^\r\n]+)/u.exec(block)?.[1]?.trim()
        if (keyPath === undefined) continue
        for (const name of ['DisplayIcon', 'InstallLocation']) {
          try {
            const value = execFileSync('reg', ['query', keyPath, '/v', name], { encoding: 'utf8', timeout: 5_000, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] })
            const raw = /REG_(?:SZ|EXPAND_SZ)\s+(.+)$/mu.exec(value)?.[1]?.trim()
            if (raw === undefined || raw === '') continue
            const cleaned = raw.replace(/^"|"$/g, '').replace(/,\d+$/u, '')
            out.push(cleaned)
          } catch { /* value absent */ }
        }
      }
    } catch { /* registry unavailable */ }
  }
  return out
}

/** Every candidate executable path, in probe order. */
export function workbuddyAppExecutableCandidates(platform = process.platform, home = homedir(), env = process.env) {
  const out = []
  const override = typeof env[WORKBUDDY_APP_EXECUTABLE_ENV] === 'string' ? env[WORKBUDDY_APP_EXECUTABLE_ENV].trim() : ''
  if (override !== '') out.push(override)
  if (platform === 'win32') out.push(...windowsCandidates(env))
  if (platform === 'darwin') {
    for (const root of ['/Applications', join(home, 'Applications')]) {
      for (const name of MACOS_APP_BUNDLE_NAMES) out.push(join(root, name))
    }
    for (const root of ['/Applications', join(home, 'Applications')]) {
      try {
        for (const entry of readdirSync(root)) {
          for (const name of MACOS_APP_BUNDLE_NAMES) out.push(join(root, entry, name))
        }
      } catch { /* directory absent */ }
    }
  }
  if (platform === 'linux') {
    for (const name of ['workbuddy', 'workbuddy-ai']) {
      out.push(join('/usr/bin', name), join('/usr/local/bin', name), join('/opt', name, name))
    }
  }
  return out
}

/** The first existing file, or undefined. */
export function findWorkBuddyAppExecutable(platform = process.platform, home = homedir(), env = process.env) {
  for (const candidate of workbuddyAppExecutableCandidates(platform, home, env)) {
    try {
      const stat = statSync(candidate)
      if (stat.isFile()) return candidate
      if (stat.isDirectory() && candidate.endsWith('.app')) {
        const executable = macosBundleExecutable(candidate)
        if (executable !== undefined && existsSync(executable)) return executable
      }
    } catch { /* unreadable: next */ }
  }
  if (platform === 'darwin') {
    for (const root of ['/Applications', join(home, 'Applications')]) {
      try {
        for (const entry of readdirSync(root)) {
          for (const name of MACOS_APP_BUNDLE_NAMES) {
            const bundle = join(root, entry, name)
            if (!isWorkBuddyBundle(bundle)) continue
            const executable = macosBundleExecutable(bundle)
            if (executable !== undefined && existsSync(executable)) return executable
          }
        }
      } catch { /* directory absent */ }
    }
  }
  return undefined
}

/** Ask the app's own binary for its key payload. */
export function fetchAtRestKeyPayload(executable) {
  return new Promise((resolve, reject) => {
    const source = "try{process.stdout.write(process._linkedBinding('electron_browser_workbuddy_storage').loggerGet())}"
      + "catch(e){process.exitCode=3;process.stderr.write(String(e&&e.message||e))}"
    execFile(executable, ['-e', source], {
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
      timeout: KEY_FETCH_TIMEOUT_MS,
      windowsHide: true,
      maxBuffer: 1024 * 1024,
    }, (error, stdout, stderr) => {
      if (error !== null) {
        reject(new Error(`workbuddy: the desktop app did not provide its at-rest key (${String(stderr).trim() || error.message})`))
        return
      }
      const payload = String(stdout).trim()
      if (payload === '') {
        reject(new Error('workbuddy: the desktop app returned an empty at-rest key payload'))
        return
      }
      resolve(payload)
    })
  })
}

const keyById = new Map()
let inflight
let lastFailureAtMs = 0

function ensureKeys({ platform = process.platform, home = homedir(), env = process.env } = {}) {
  if (keyById.size > 0) return Promise.resolve()
  if (Date.now() - lastFailureAtMs < KEY_FAILURE_BACKOFF_MS) return Promise.resolve()
  inflight ??= (async () => {
    const candidates = workbuddyAppExecutableCandidates(platform, home, env).filter(path => {
      try { return existsSync(path) } catch { return false }
    })
    if (candidates.length === 0) { lastFailureAtMs = Date.now(); return }
    let any = false
    await Promise.all(candidates.map(async executable => {
      try {
        const key = deriveAtRestKey(await fetchAtRestKeyPayload(executable))
        keyById.set(deriveAtRestKeyId(key), key)
        any = true
      } catch { /* one build failing must not hide the others */ }
    }))
    lastFailureAtMs = any ? 0 : Date.now()
  })().finally(() => { inflight = undefined })
  return inflight
}

/** Warm the key cache. */
export function primeAtRestKeys(options) {
  return ensureKeys(options)
}

/** The key for one id, or undefined. */
export async function readAtRestKeyById(keyId, options) {
  await ensureKeys(options)
  return keyById.get(keyId)
}

/**
 * A synchronous opener for credential fields, or undefined when no installed
 * build can supply the key. The caller awaits this once per scan.
 */
export async function encryptedFieldOpener(options) {
  await ensureKeys(options).catch(() => undefined)
  if (keyById.size === 0) return undefined
  return field => {
    if (!isEncryptedFieldWrapper(field)) throw new Error('workbuddy: not an encrypted field wrapper')
    const keyId = encryptedFieldKeyId(field)
    if (keyId === undefined) throw new Error('workbuddy: encrypted field has no key id')
    const key = keyById.get(keyId)
    if (key === undefined) throw new Error('workbuddy: no at-rest key available for this encrypted field')
    return openEncryptedField(field, key)
  }
}
