# 新渠道接入方案：浏览器登录 + 每日签到

> 适用对象：`vendor/channel-pack` 里的原生渠道——需要账号登录（浏览器授权 / 设备码 / 扫码 / 短信）、有免费或订阅额度、可能带每日签到/领取，且不是「填一个 API Key 就能用」的供应商。
>
> 不适用：
> - 纯 API Key / OpenAI 兼容中转站 → 只改 `src/providers/registry.json`。
> - 依赖本机桌面 App 登录态、需要改写上游请求体、有独立账单 host → 参考主仓原生 lane `src/workbuddy*.js`，不是本文范围。
>
> 本文以当前仓库的实际实现为依据，文件路径均相对仓库根目录。行号会漂移，请按「文件 + 符号」查找。

---

## 0. 最小可行接入（先定义做完是什么样）

一个新渠道达到「可用」的最低标准：

1. 在渠道卡片点「添加账号」，能在浏览器完成登录；
2. 登录完成后账号出现在账号池，重启 DSH 后仍存在；
3. 模型列表能显示（远端目录或兜底表），模型可被选中；
4. 能完成一次真实推理（流式返回，工具调用不崩）；
5. 有签到能力时，「一键领取」能返回真实结果，自动签到能覆盖该渠道；
6. 账号可停用/删除/刷新，备份恢复能识别它的凭据前缀。

余额、签到状态、图片、思考档位属于增强项；但**登录、模型、推理、账号持久化**四件事必须闭环，否则不要接。

---

## 1. 先判断属于哪条 lane

| 类型 | 放哪 | 代码量 | 典型 |
| :--- | :--- | :--- | :--- |
| API Key / OpenAI 兼容 | `src/providers/registry.json` | 一条 JSON | 大多数「代理商 / 中转站」 |
| 免费额度 + 浏览器登录 + 签到 | `vendor/channel-pack/src/<id>-*.ts` | 中～大 | Qoder、TRAE、MiniMax、Loomy |
| 桌面 App 登录态 / 私有协议 / 改写请求体 | 主仓 `src/<id>*.js` + `src/aggregate.js` 分支 + `index.js` 路由 | 大 | WorkBuddy |

本文只讲第二类。判断标准：**凭据是不是用户浏览器授权后拿到的 token？** 是 → channel-pack；不是（静态 key、桌面 App 文件、云厂商 ADC）→ 另外两条。

---

## 2. 写代码前：协议侦察清单

不要先写 TypeScript。先把下面每一项实测出来，记录到 `docs/<id>-protocol-notes.md`（MiniMax 已有同类笔记可参考格式）。

### 2.1 登录

| 项 | 要确认的内容 |
| :--- | :--- |
| 形态 | 设备码 + PKCE / 浏览器重定向 + 本地回调 / 轮询 state / 扫码 / 短信 |
| 端点 | 申请 code / 换 token / 刷新 token / revoke / 用户信息 |
| 参数 | `client_id`、`scope`、`audience`、`redirect_uri`、`code_challenge`、`device_code` |
| 返回 | `access_token`、`refresh_token`、`expires_in`、`token_type`、账号 id/昵称字段 |
| 轮询 | 间隔、超时、pending 错误码、拒绝/过期错误码 |
| 请求头 | UA、`Origin`、`Referer`、设备 id、客户端版本；哪些是上游硬校验的 |
| 续期 | 是否有 refresh 端点；refresh_token 是否轮换；失败是否要求重新登录 |

### 2.2 模型目录

| 项 | 要确认的内容 |
| :--- | :--- |
| 端点 | 是否需要登录；是否分页；是否有 `region` / `buildEnv` 参数 |
| 形状 | `data[]` / `models[]`；id、展示名、上下文、最大输出、模态、思考档位、免费标记 |
| 口径 | 上下文取哪个字段（**优先最大档，不是默认档**）；思考是 forced_on / switchable / 无 |
| 失败 | 远端失败时是否有可镜像的兜底表；兜底表必须与远端实测一致 |
| TTL | 目录缓存时间；失败冷却 |

### 2.3 推理

| 项 | 要确认的内容 |
| :--- | :--- |
| 协议 | OpenAI Chat / OpenAI Responses / Anthropic Messages |
| 端点 | 是否在 `/v1` 之外；是否与目录不同 host |
| 流式 | SSE 事件名、结束标记、错误事件 |
| 能力 | 工具调用、图片、思考块、usage 字段（是否只有 cacheRead、没有 totalTokens） |
| 限制 | 是否拒绝非流式、`developer` 角色、`tool_choice` 对象、特定 UA/指纹 |
| 错误 | 401 / 402 / 429 / 5xx 的业务码与可读文案 |

### 2.4 积分与签到

| 项 | 要确认的内容 |
| :--- | :--- |
| host | 账单/签到是否与聊天不同 host（WorkBuddy 就是不同 host） |
| 状态 | 是否有独立 status 端点；字段如何映射到 `CheckinStatus` |
| 领取 | 领取端点、请求体、成功/已领/未开启的业务码 |
| 幂等 | 重复领取是返回错误、返回成功但 +0、还是 `replayed: true` |
| 日界 | 按 UTC+8 还是 UTC；每天几点刷新；「已领」是否可能指昨天 |
| 单位 | 积分 / token / 美元 / 次数；是否一个账号多个资源包 |
| 到期 | 资源包的 `expiredTime` 与 `deductionEndTime` 哪个才是「会作废」 |

### 2.5 产出

在仓库里留一份协议笔记，至少包含：

- 实测日期、账号区域（CN/国际）、请求/响应样例（**删掉 token**）；
- 登录时序图；
- 签到刷新时间与幂等判据；
- 已知限制（图片未实测、余额接口缺失等）。

仓库目前没有独立的协议笔记目录。既有做法是把它写在渠道源码顶部：`minimax-product.ts` / `minimax-adapter.ts` 的头部注释就是完整实测记录（协议、必须发的字段、实测数字、未实现项）。新渠道照此写在 `<id>-product.ts` 顶部；内容长到影响读代码时再拆到 `docs/`。

这份笔记是后续维护者判断「代码里的兜底是不是编的」的唯一依据。

---

## 3. 架构与数据流

```
client/src/60-pages/40-channels.js  (渠道卡片)
  │
  ├─ account.create ──► channel-pack-rpc.ts ──► XxxAuth.startLogin()
  │                                             └─ 返回 loginUrl（立即）
  │                                             └─ 后台 poll 换 token
  │                                             └─ credentials.set(ref, JSON)
  │                                             └─ pool.updateAccount(...)
  ├─ login.poll ─────► 通用：凭据出现即 done
  ├─ model.list ─────► ctx.llm.listModels() ──► XxxAdapter.listModels()
  ├─ 推理 ───────────► XxxAdapter.stream() ──► 上游 SSE
  ├─ credits.status ─► channel-pack-rpc.ts ──► XxxCredits.fetchStatus()
  ├─ credits.claimAll ► collectClaimResults() ─► XxxCredits.claim()
  ├─ credits.balances ► collectCreditBalances() ─► XxxCredits.fetchBalance()
  └─ provider.status ─► modelAdapters[provider].listAllModels() + pool 计数
```

层次职责：

| 层 | 职责 | 不应该做 |
| :--- | :--- | :--- |
| `*-product.ts` | 身份、端点、默认凭据 ref、兜底模型 | 发网络请求 |
| `*-auth.ts` | 登录、token 持久化、续期 | 构造推理请求 |
| `*-adapter.ts` | 模型目录、推理、usage、错误语义 | 读写账号池的登录状态 |
| `*-credits.ts` | 余额、签到状态、领取 | 猜一个 0 或假状态 |
| `channel-pack-rpc.ts` | 把 RPC 分派到上面的服务 | 写渠道协议细节 |
| `index.ts` | 装配：实例化、注册、传参 | 业务分支 |
| 客户端 | 展示与能力表 | 推断服务端能力 |

---

## 4. 文件清单

| 文件 | 新增/修改 | 作用 | 必须 |
| :--- | :--- | :--- | :--- |
| `vendor/channel-pack/src/<id>-product.ts` | 新增 | 产品常量、端点、兜底目录 | 是 |
| `vendor/channel-pack/src/<id>-auth.ts` | 新增 | 登录 + 续期 | 是 |
| `vendor/channel-pack/src/<id>-adapter.ts` | 新增 | `LlmAdapter` 实现 + 注册函数 | 是 |
| `vendor/channel-pack/src/<id>-credits.ts` | 新增 | 余额 / 签到 / 领取 | 有签到或余额时 |
| `vendor/channel-pack/src/index.ts` | 修改 | 实例化、注册适配器、RPC 传参 | 是 |
| `vendor/channel-pack/src/channel-pack-rpc.ts` | 修改 | `account.create` / `refresh` / `credits.*` 分派 | 是 |
| `vendor/channel-pack/src/channel-pack-store.ts` | 修改 | `REF_PREFIX_TO_PROVIDER`（备份恢复） | 是 |
| `vendor/channel-pack/src/account-probe.ts` | 修改 | 「测试 / 重测」的适配器分派 | 是 |
| `vendor/channel-pack/src/types.ts` | 修改 | 新 RPC 形状 / 新字段 | 按需 |
| `vendor/channel-pack/src/auto-checkin.ts` | 通常不改 | 自动遍历 `credits.claimAll` | 否 |
| `client/src/60-pages/40-channels.js` | 修改 | 渠道行、能力表、图标 | 是 |
| `client/src/10-copy.js` | 修改 | 新文案 key | 按需 |
| `scripts/channel-pack-test.mjs` 等 | 修改 | 回归 fixture 的 provider 清单 | 是 |
| `scripts/lib/channel-pack-gate.mjs` | 修改 | 防回退 marker | 按需 |
| `vendor/channel-pack/pack.js` | 生成 | 渠道包 bundle | 生成 |
| `packages/standalone/channels/business.mjs` | 生成 | 独立服务产物 | 生成 |
| `client.js` | 生成 | 客户端 bundle | 生成 |

---

## 5. Step 1：产品定义 `<id>-product.ts`

只放「常量 + 类型 + 查表」，不要有网络请求。

```ts
export interface XxxFallbackModel {
  id: string
  name: string
  contextWindow: number
  maxTokens: number
  supportsImage: boolean
  /** 只有远端确实下发 effort_options 时才写；否则省略 */
  effortOptions?: readonly string[]
  defaultEffort?: string
  /** forced_on / switchable；未知就不要写 */
  thinkingMode?: string
}

export interface XxxProduct {
  id: string                    // 小写字母/数字，不含 "-"、"/"
  displayName: string
  defaultCredentialRef: string  // 例：XXX_ACCESS_TOKEN
  apiHost: string
  openApiBase: string           // 如果需要
  fallbackModels: readonly XxxFallbackModel[]
}

export const XXX: XxxProduct = {
  id: 'xxx',
  displayName: 'XXX',
  defaultCredentialRef: 'XXX_ACCESS_TOKEN',
  apiHost: 'https://api.example.com',
  openApiBase: 'https://open.example.com',
  fallbackModels: [
    // 必须与远端实测一致；不要按截图/记忆补能力
  ],
}

export const ALL_XXX_PRODUCTS = [XXX] as const
export function xxxProductById(id: string) {
  return ALL_XXX_PRODUCTS.find(product => product.id === id)
}
```

要点：

- **provider id 用小写字母/数字，不要带 `-`、`_`、空格**。凭据 ref 由 `account.create` 拼成 `${provider.toUpperCase()}_ACCOUNT_<HEX>`；`channel-pack-store.ts` 的 `REF_PREFIX_TO_PROVIDER` 和恢复正则从同一张表派生，前缀按 `[A-Z]` 约定登记。id 与该表里的前缀必须对齐，漏加 → 备份恢复认不出账号（见 9.3）。
- 有国内/国际两版时，用一个 product 类型 + 两个常量 + `productById`，不要复制两套代码；RPC 分支里一律用查表得到的 `product`，不要出现字面量（Qoder CN/全球混用就是这么出的缺陷）。
- 兜底模型表是「远端失败时的展示兜底」，不是能力声明。远端没有的字段不要编：上下文取**最大档**，不是默认档；思考档位只有远端下发才写。

---

## 6. Step 2：登录服务 `<id>-auth.ts`

### 6.1 三种浏览器登录形态

| 形态 | 时序 | 适合 | 参考 |
| :--- | :--- | :--- | :--- |
| 设备码 + PKCE | 申请 code → 立即返回 `verification_uri_complete` → 后台轮询 token | 上游支持 OAuth device flow | `minimax-auth.ts`、Qoder |
| state + 轮询 | 打开授权页 → 后台轮询/回调换 token → 返回结果 promise | 上游只给浏览器回调 | `lobsterai` |
| 本地回调 | 起本地 HTTP 监听 → 浏览器回跳 → 换 token | 上游允许 `http://127.0.0.1` | Gemini |
| 扫码 / 短信 | 返回本地弹窗页或 `loginMode: 'sms'` | 微信/手机号登录 | Loomy |

### 6.2 设备码骨架

```ts
export class XxxAuth extends Service {
  readonly credentialRefName = XXX.defaultCredentialRef

  constructor(ctx: Context, private readonly options: XxxAuthOptions = {}) {
    super(ctx, options.serviceName ?? `${XXX.id}Auth`)
  }

  /**
   * 两步式：立即返回 loginUrl，后台轮询换 token。
   * 绝不能等授权完成才返回 URL —— window.open 只在用户手势窗口内有效。
   */
  async startLogin(): Promise<StartedXxxLoginFlow> {
    const auth = await this.fetchDeviceAuthorization()
    const controller = new AbortController()
    const result = pollXxxDeviceToken(auth, {
      fetcher: this.options.fetchImpl ?? fetch,
      signal: controller.signal,
      product: XXX,
    })
    // 调用方可能先放弃；先挂空处理器，避免 unhandledRejection
    result.catch(() => {})
    return {
      loginUrl: auth.verificationUriComplete,
      result,
      close: () => controller.abort(),
    }
  }

  async persistLogin(credential: XxxCredential, options: { refName: string; nickname?: string }) {
    await this.ctx.credentials.set(
      credentialRef(options.refName),
      JSON.stringify({ ...credential, ...options.nickname ? { nickname: options.nickname } : {} }),
    )
    return { accountId: credential.account_id }
  }

  async refreshAccountCredential(refName: string, pool?: AccountPool, accountId?: string) {
    // 只读写传入的 ref；成功后把 expiresAt 写回 pool（传 pool + accountId）
  }
}
```

### 6.3 state + 轮询骨架

```ts
async startLogin({ refName }: { refName: string }) {
  const started = await this.beginBrowserFlow() // 返回 loginUrl + 内部 promise
  return {
    loginUrl: started.loginUrl,
    result: started.result, // 后台完成时 resolve 凭据
  }
}
```

### 6.4 凭据与续期规则

- 凭据 JSON 至少包含：`access_token`、`refresh_token?`、`expires_in` / `expires_at`、账号 id / 昵称、区域。
- **只在完整拿到凭据后一次性 `credentials.set`**。不要分两次写：`login.poll` 只检查「凭据存在」，部分 JSON 会被当成登录成功，实际一发请求就失败（ZCode 为此加了形状校验，新渠道不要依赖它）。
- `expiresAt` 用响应里的 `expires_in` 计算，**不要假设 access_token 是 JWT**（MiniMax 的 token 不是 JWT，解码会永远拿不到过期时间）。
- 续期入口必须按「解析凭据时用的那个 ref」执行，并传 `pool` + `entry.id`，否则续期成功但界面仍显示已过期（仓库里 7 个分支曾同时漏传）。
- 有 refresh 端点就是真续期；没有就只能做有效性探测，失效时明确要求重新登录，不要伪造成功。

### 6.5 安全

- 不把 token 写日志、不放进错误消息、不落到临时文件。
- 登录失败要删掉占位账号，不能留下「无凭据幽灵账号」。
- 用户取消/关闭弹窗要能 abort 后台轮询，避免定时器泄漏。

---

## 7. Step 3：适配器 `<id>-adapter.ts`

### 7.1 必须实现的方法

```ts
import { LlmAdapter, LlmError } from '@deepseek-ai/dsh-llm'
import { registerAdapterIdempotent } from './llm-register-compat.js'
import { providerCatalogVisible } from './account-pool.js'

export class XxxAdapter extends LlmAdapter {
  providerInfo(provider: string) { /* 展示名、默认模型等 */ }
  listAllModels(): readonly { id: string; name: string }[] { /* 同步，不套黑名单 */ }
  async listModels(_provider: string) { /* 无账号时返回 []，不要抛错 */ }
  async resolveModel(provider: string, model: string) { /* 上下文/最大输出/思考档位 */ }
  async prepareCall(provider: string, model: string, signal?: AbortSignal) { /* 兼容 shim */ }
  async *stream(options: GenerateOptions) { /* 抛 LlmError，不要静默空流 */ }
}

export function registerXxxLlm(ctx: Context, options: XxxAdapterOptions): XxxAdapter {
  const adapter = new XxxAdapter(options)
  registerAdapterIdempotent(ctx.llm, [XXX.id], adapter)
  return adapter
}
```

### 7.2 目录

- `listModels`：没有可用账号时返回 `[]`（DSH 会隐藏该 provider 分组），**不要抛错**。
- `listAllModels()`：**必须同步返回数组**，不能 `async`。它被 `channel-pack-rpc.ts` 的 `provider.status` / `model.list` 直接消费，返回 Promise 会触发 `all is not iterable` / `all.map is not a function`。
- 黑名单过滤放在 `listModels`，不要污染 `listAllModels`。
- 远端失败时回退产品里的兜底表；不要每次请求都重拉目录。
- 未知模型不要编 `context` / `maxTokens`；非法值（0、负数、NaN）会让 DSH 整轮对话起不来。

### 7.3 推理

- 过期先静默续期一次，再重试；仍然 401 就抛 `LlmError`（AUTH）。
- 429 / 402 / 额度耗尽要抛可识别错误，让账号池做轮换或限流标记；不要当作普通 500。
- **不允许静默返回空流**。Qoder 早期就因此表现成「干净地停止、无任何报错」。
- 工具调用、思考块、图片按上游实际支持处理；不支持的显式抛错，不要静默丢弃。
- usage 里如果上游只给 `cacheRead` 而没有 `totalTokens`，走 `llm-register-compat.ts` 的合成逻辑（见 marker `usage: { ...usage, totalTokens }`）。

---

## 8. Step 4：积分与签到 `<id>-credits.ts`

### 8.1 状态映射

```ts
export interface CheckinStatus {
  active: boolean
  todayCheckedIn: boolean
  streakDays: number
  dailyCredit: number
  todayCredit: number
  isStreakDay: boolean
  totalCredits: number
  checkinDates: string[]
  activityName: string
  themeName: string
  endTime: string
  actionRequired?: boolean
}
```

- 有独立 status 端点：如实映射；判据以业务码为准（例如 MiniMax 是 `is_today && status === 3`），不要用「有没有 Claimable」猜。
- 没有独立 status 端点：在 `credits.status` 里返回 `status: null`，让 UI 隐藏徽标；**不要伪造一份全 false 的状态**。
- `actionRequired: true` 表示「用户需要先去别处开通/操作」，UI 会单独醒目展示 `message`。

### 8.2 领取结果

```ts
export type ClaimOutcome =
  | { kind: 'claimed'; credit: number; streakDays: number; isStreakDay: boolean; unit?: 'token' | 'credit'; coversToday?: boolean }
  | { kind: 'already-claimed'; message: string; coversToday?: boolean }
  | { kind: 'inactive'; message: string; actionRequired?: boolean; coversToday?: boolean }
  | { kind: 'failed'; code: number; message: string }
```

- `coversToday: false`：这条结果看到的是「刷新前/上一轮」的痕迹，不能算今天已处理。Qoder 每天 10:00（UTC+8）刷新，上午看到的 `CLAIMED` 属于昨天；漏标会让当天额度整天漏领。
- `unit: 'token'`：ZCode 这类按 token 发放的渠道；不标就按积分显示。
- 幂等判据必须来自响应：`replayed: true`、业务码、`already claimed` 文案都行，但不要靠「HTTP 200 就算成功」。
- 重复领取可能返回 200 + 0 积分；如果无法区分，必须开 `precheckStatus` 先查状态（TRAE 曾因此把已签到报成领取成功）。

### 8.3 余额

- 余额和账号列表分开查（`credits.balances`），不要把网络请求塞进 `account.list`。
- 一个账号可能有多个资源包；优先用「本周期剩余」口径，不要把终身剩余加起来（Qoder 的 155.67 vs 655.67 就是口径差异）。
- 查不到时返回 `balance: null` + `error` 文案，不要显示 0；0 会让用户以为额度真的没了。

### 8.4 一键领取

在 `channel-pack-rpc.ts` 的 `credits.claimAll` 里优先用共享 helper：

```ts
const value = await collectClaimResults<XxxCredential, XxxProduct>(accounts, XXX, {
  resolve: ref => ctx.credentials.resolve(ref),
  fetchStatus: credential => fetchXxxCheckinStatus(credential, XXX),
  claim: credential => claimXxxDailyCheckin(credential, XXX),
  // precheckStatus: false 仅当 claim 内部已经查过状态（Qoder/LobsterAI）
  warn: msg => ctx.logger?.warn?.(msg),
})
return { ok: true, value }
```

`precheckStatus` 默认 `true`：先查状态，已签/未开启就不发领取请求。只有「claim 内部自带状态判断」时才传 `false`，否则会重复请求或误报成功。

### 8.5 自动签到

`auto-checkin.ts` 会自动遍历「账号池里有账号的渠道」并调用 `credits.claimAll`，**新渠道通常不需要改这里**。它按 UTC+8 每天跑一次，单渠道失败不挡其它渠道。

只有一种情况需要加进 `isAutoCheckinExcluded()`：领取本身有昂贵副作用（ZCode 每次都要拉起浏览器产 captcha，代价发生在调用期间，事后再判断已经太晚）。普通 HTTP 签到不要排除。

---

## 9. Step 5：服务端接线

### 9.1 `index.ts`

```ts
const xxx = new XxxAuth(ctx)
const xxxAdapter = registerXxxLlm(ctx, {
  credentialRef: credentialRef(XXX.defaultCredentialRef),
  resolveCredential: async (modelId?: string) => {
    const available = await pool.getAvailableAccount(XXX.id, modelId ?? '')
    if (available) return available.credential as unknown as XxxCredential
    // 回退到默认单凭据 ref；只读本 provider 的 ref
  },
  refresh: async (accountId?: string) => {
    const available = await accountForRefresh(XXX.id, accountId)
    if (available) await xxx.refreshAccountCredential(available.entry.credentialRef, pool, available.entry.id)
    else await xxx.refresh()
  },
  fetchRemoteModels: () => xxx.fetchRemoteModelsOnly(pool),
  accountPool: pool,
  product: XXX,
})
```

然后：

1. `modelAdapters` 表加 `xxx: pruned(XXX.id, xxxAdapter)`；
2. `registerChannelPackRpc(...)` 的 provider 形参**追加在 `gemini` 之后、`modelAdapters` 之前**；
3. `ctx.effect(...)` 里按需注册定时续期（与其它 provider 一致）；
4. 如果 provider 有登录态探测/账号昵称修复，按现有 provider 的方式挂启动任务，失败只告警不阻塞。

> ⚠️ `registerChannelPackRpc` 是**位置传参**，历史上已因少传/插队错位复发 6 次。改完必须 `rg "registerChannelPackRpc\\("` 把所有调用点（含测试）一起补。

### 9.2 `channel-pack-rpc.ts` 触点表

| RPC | 必须 | 要做什么 |
| :--- | :--- | :--- |
| `account.create` | 是 | 调 `auth.startLogin`；先建占位账号；后台持久化凭据并回填昵称/expiresAt/refreshable；失败删占位；返回 `{ accountId, loginUrl }` |
| `login.poll` | 否 | 通用：凭据出现即 `done`；只有特殊形状才加校验 |
| `account.refresh` | 是 | `switch (entry.provider)` 加分支，调 `refreshAccountCredential(entry.credentialRef, pool, entry.id)` |
| `account.test` / `account.retest` | 是 | `account-probe.ts` 加适配器分支，否则「测试」报 `Unsupported probe adapter` |
| `credits.balances` | 有 `CHANNEL_CREDITS` 条目时 | 逐账号查余额；失败带 `error`，不要 0 |
| `credits.status` | 仅客户端标 `status: true` | 有状态端点就真查；没有就返回 `status: null` |
| `credits.claimAll` | 有 `claim: true` 时 | `collectClaimResults` 或自写逐账号循环 |
| `provider.status` | 否 | 通用：`modelAdapters[provider].listAllModels()` + 账号计数 |
| `model.list` | 否 | 通用：`ctx.llm.listModels` + `modelAdapters.listAllModels` |
| `provider.setEnabled` | 否 | 通用：关模型 + 停账号 |
| `account.delete/reset/reorder/update` | 否 | 通用 |
| `onboarding.*` | 按需 | 只有 Loomy 式「先开通再领取」才需要 |
| `credits.permanentLock` | 按需 | 只有「永久积分」概念才需要 |

`account.create` 的关键顺序（不要颠倒）：

1. 生成 `id`、`refName = ${PROVIDER.toUpperCase()}_ACCOUNT_${shortId().toUpperCase()}`；
2. 调 `auth.startLogin({ refName })`，拿到 `loginUrl`；
3. **先** `pool.addAccount({ id, provider, nickname: id, credentialRef: refName, enabled: true, refreshable: false, createdAt })` 建占位；
4. `started.result.then(...)` 里 `auth.persistLogin(...)` → `pool.updateAccount(id, { nickname, expiresAt, refreshable })`；
5. `.catch(...)` 里 `pool.removeAccount(id)`，避免幽灵账号；
6. 立即返回 `{ accountId: id, loginUrl }`。

占位账号必须在返回前登记：前端拿到 `accountId` 后立刻开始 `login.poll`，晚一步就会 404/看不到账号。

### 9.3 `channel-pack-store.ts`

把新 provider 加进 `REF_PREFIX_TO_PROVIDER`：

```ts
const REF_PREFIX_TO_PROVIDER = [
  // ...
  ['XXX', 'xxx'],
]
```

这张表同时决定：

- `isSupportedProvider(provider)` 是否放行（不加 → 所有账号操作报 `provider-unsupported`）；
- `{PREFIX}_ACCOUNT_{HEX}` 正则能否识别；
- `state.json` 丢失时备份恢复能否重建该渠道账号。

历史上已因漏加复发 3 次（minimax、opencode、gemini）。保持它和客户端 `CHANNEL_PROVIDERS` 同序，便于逐项核对。

### 9.4 `account-probe.ts`

在 `probeWithAdapter` 的分派链里加：

```ts
} else if (entry.provider === XXX.id) {
  adapter = new XxxAdapter({
    credentialRef: ref,
    resolveCredential: async () => credential as XxxCredential,
    refresh: async () => {},   // 探测不触发续期
    product: XXX,
  })
}
```

判据：**适配器会不会写 `modelRateLimits`**（额度耗尽/限流换号）。会写就必须有分支，否则「测试」报 `Unsupported probe adapter`、「重测」永远清不掉标记。这个分派表已因漏加复发 4 次。

### 9.5 `types.ts`

只有新增 RPC 方法或新字段时才改。复用现有形状时不用动：

- 登录：`RpcCreateAccountRequest` / `RpcCreateAccountResponse`（`loginMode?: 'url' | 'sms'`）；
- 轮询：`RpcPollLoginRequest` / `RpcPollLoginResponse`；
- 积分：`RpcCreditsStatus*` / `RpcCreditsClaimAll*` / `RpcCreditsBalances*`。

---

## 10. Step 6：客户端接线

### 10.1 三个表

`client/src/60-pages/40-channels.js`：

```js
const CHANNEL_PROVIDERS = [
  // ...
  { id: 'xxx', name: 'XXX', org: '厂商', accent: '#123456', note: '浏览器登录 · 每日签到', login: 'browser' },
]

const CHANNEL_CREDITS = {
  // ...
  xxx: { claim: true, status: true, unit: 'credit' },
}

const CHANNEL_ICONS = {
  // ...
  xxx: 'data:image/png;base64,...',
}
```

### 10.2 `CHANNEL_CREDITS` 的真实作用

| 字段 | 触发的 RPC | UI 效果 |
| :--- | :--- | :--- |
| 任意键（如 `claim`） | `credits.balances`（卡片挂载时 + 每 90 秒心跳） | 余额汇总 + 账号余额 |
| `claim: true` | `credits.claimAll` | 「一键领取」按钮 |
| `status: true` | `credits.status` | 今日签到徽标 / 连续天数 |
| `unit: 'tokens' / 'dollars' / quota` | 无 | 只影响金额单位显示 |

所以：**只要加了 `CHANNEL_CREDITS` 条目，就必须实现 `credits.balances`**；只有 `status: true` 才必须实现 `credits.status`；只有 `claim: true` 才必须实现 `credits.claimAll`。三者可以独立。

服务端 `credits.balances` 对没有分支的 provider 直接返回 `bad-request: unsupported provider`。客户端没显示这条错误，是因为它先用 `CHANNEL_CREDITS` 门控（`loadBalances` 首行）。**加了条目却没实现分支 → 用户卡片上就是这句英文错误**。

### 10.3 登录 UI 是通用的

只要 `account.create` 返回 `{ accountId, loginUrl }`，现有卡片就会：

1. 在用户点击的同一手势窗口内 `window.open('about:blank')` 占位；
2. 拿到 URL 后 `location.replace(url)`；弹窗被拦截时回退 `post('/open-external')`；
3. 每 3 秒调 `login.poll`，直到凭据出现或 10 分钟超时。

轮询返回 `{ done: true, success: true, login }`（`login` 是昵称）时卡片提示「已添加」并刷新账号/模型/积分；`{ done: true, success: false, error }` 或中途带非空 `error` 时提示失败原因 `{reason}`。

**不需要为新渠道写登录 UI**。只有短信验证码形态才需要 `loginMode: 'sms'` + `login.sendSms` / `login.submitSms`，并渲染表单。

### 10.4 `validateChannelResult`

现有校验已覆盖 `provider.status`、`account.list`、`model.list`、`credits.status`、`credits.balances`、`credits.claimAll` 的形状。只有新增方法或新增字段时才加分支。

Qoder 这次「渠道返回的数据格式无效」就是教训：服务端契约写的是 ISO 字符串，客户端校验器却要求数字，整包被判坏响应，模型清空并回退快照文案。新增字段时**先看 `types.ts` 的声明，再写校验**；能兼容就接受「有限数字或非空字符串」，不要按旧实现猜类型。

### 10.5 文案与图标

- 行内 `note` 足够时不必加 `chan.note.<id>`；`CHANNEL_PROVIDERS` 里已有 `note`/`org` 字段。
- 图标是 base64 data URL，缺失时卡片会没有图标，但不影响功能。
- 新增错误文案走 `chan.*` key，不要硬编码中文到组件里。

---

## 11. Step 7：测试

### 11.1 本地回归脚本

| 脚本 | 覆盖 | 新渠道要加什么 |
| :--- | :--- | :--- |
| `scripts/channel-pack-test.mjs` | 挂载 pack / 源码，验证适配器注册、unsupported 矩阵、账号隔离 | 更新 `adapters.size` 等计数；把新 provider 加进成功/失败 fixture |
| `scripts/channel-pack-test.mjs --source --channels-only` | 直接跑 TypeScript 源码 | 需要 `typescript` 依赖；本仓库无 `node_modules` 时可能不可用 |
| `scripts/channel-login-test.mjs` | 客户端登录两阶段、弹窗、轮询、取消 | 若登录形态特殊（SMS/手动回调）加用例 |
| `scripts/channel-credits-rpc-test.mjs` | `credits.status/claimAll/balances` 的 RPC 形状与无网络 | 把 provider 加进 `providers` 列表并补 fetch fixture |
| `scripts/channel-credits-ui-test.mjs` | 卡片余额/签到/领取渲染 | 新能力组合加断言 |
| `scripts/channel-model-actions-test.mjs` | 模型禁用/关闭全部/显示列表 | 新适配器的 `listAllModels` 同步性 |
| `scripts/channel-response-ui-test.mjs` | RPC 响应校验与卡片渲染 | 新字段/新方法加通过/拒绝用例 |
| `scripts/channel-pack-gate-test.mjs` | 生成物 marker 不回退 | 新 durable 特性加 marker |
| `scripts/test-all.mjs` | 统一入口 | 无需改，除非新增脚本 |

Fixture 规则：**不碰真实凭据、不发真实网络**。用 `ctx.credentials.resolve` 的假实现和 `globalThis.fetch` 的路径匹配返回固定 JSON。真实账号验证单独做。

### 11.2 真实账号验收

1. 在 DSH 渠道卡片点「添加账号」，完成浏览器登录；
2. 确认账号出现在列表，昵称/过期时间合理；
3. 展开模型列表，确认数量与远端一致；
4. 发一条真实消息（最好包含一次工具调用）；
5. 点「一键领取」，确认返回真实积分/已签/未开启，而不是泛化错误；
6. 重启 DSH，确认账号、模型、签到状态仍在；
7. 测试停用/启用、删除账号、刷新凭据；
8. 如果支持多账号，确认自动选号不会串到其它 provider。

### 11.3 回归清单（每次改完必看）

- `pack.js` / `business.mjs` / `client.js` 的 `--check` 是否通过；
- 新 provider 是否同时出现在：store 前缀表、客户端 `CHANNEL_PROVIDERS`、`modelAdapters`、RPC 形参、probe 分派；
- 账号备份导出/导入后，新 provider 的账号是否还能恢复；
- 自动签到跑一轮后，`auto-checkin.json` 是否出现该渠道且 `providerDates` 正确。

---

## 12. Step 8：构建、安装、验证

```bash
# 1. 渠道包（esbuild；无 node_modules 时按仓库既有临时依赖配方）
node scripts/build-channel-pack.mjs
node scripts/build-channel-pack.mjs --check

# 2. 独立服务产物（从 pack.js 生成，必须在 pack 之后）
node scripts/build-standalone-channels.mjs
node scripts/build-standalone-channels.mjs --check

# 3. 客户端 bundle（client/src 按 parts.json 拼接）
node scripts/build-client.mjs
node scripts/build-client.mjs --check

# 4. 回归
node scripts/channel-pack-test.mjs
node scripts/channel-pack-gate-test.mjs
```

安装到运行中的 profile：

```text
~/.dsh/profiles/<profile>/vendor/dsh-our-free-model-<version>/
  client.js
  vendor/channel-pack/pack.js
  vendor/channel-pack/qoder-auth-wasm.wasm   # 如有
```

然后**完全退出并重启 DSH**。客户端和 pack 都是启动时加载的，热改文件不会生效。

规则：

- `client.js`、`pack.js`、`business.mjs` 是生成物，**只允许由生成器重建**，手改会被 `--check` / 架构测试打回。
- 发布签名走仓库发布流程；本地不签 manifest、不 bump 版本、不建 tag。

---

## 13. 已知缺陷清单（按复发次数）

| # | 缺陷 | 根因 | 预防 |
| :--- | :--- | :--- | :--- |
| 1 | 新 provider 的 RPC 分支错位 | `registerChannelPackRpc` 位置传参，插在中间 | 只追加在 `gemini` 后、`modelAdapters` 前；改完 grep 所有调用点 |
| 2 | 「测试」报 `Unsupported probe adapter` | `account-probe.ts` 分派漏加 | 判据：适配器是否写 `modelRateLimits`；加分支 + 用例 |
| 3 | 备份恢复丢账号 | `REF_PREFIX_TO_PROVIDER` 漏加 | 与客户端 `CHANNEL_PROVIDERS` 同步；恢复用例 |
| 4 | `all is not iterable` | `listAllModels()` 写成 `async` | 必须同步返回数组 |
| 5 | 对话「干净地停止」无报错 | `stream()` 静默返回空流 | 所有失败抛 `LlmError` |
| 6 | 已签到却显示领取成功 +0 | 重复领取返回 200 且不可区分 | 开 `precheckStatus` 或解析业务码 |
| 7 | 每天漏领 | `coversToday` 没标，刷新前结果被当成今天 | 渠道自己标 `coversToday: false` |
| 8 | 续期成功但界面仍显示过期 | `refreshAccountCredential` 没传 `pool` + `entry.id` | 每个分支都传 |
| 9 | 续期刷错账号 | 调了默认单凭据 `refresh()` | 按解析凭据的 ref 刷新 |
| 10 | 过期时间永远未知 | 假设 access_token 是 JWT | 用 `expires_in` 计算 |
| 11 | 模型被清空并报「数据格式无效」 | 客户端校验与 `types.ts` 契约不一致 | 新字段先看类型；兼容数字/字符串 |
| 12 | 上下文窗口偏小、过早压缩 | 用了默认 `limit.context` 而非最大档 | 取 `context_window_options` 最大档 |
| 13 | 编造思考档位 / 图片能力 | 按截图或记忆补字段 | 远端没有就不声明 |
| 14 | CN/国际账号串用 | 分支里写死产品字面量 | 一律用 `productById` 查表 |
| 15 | 聊天和账单 host 混用 | 复用 `apiHost` 发账单请求 | 单独的 billing host 常量 |
| 16 | 自动签到拉起浏览器/烧 captcha | 没有在调用前排除 | 只有昂贵副作用才加 `isAutoCheckinExcluded` |
| 17 | 账号列表被余额请求拖慢 | 余额混进 `account.list` | 余额独立走 `credits.balances` |
| 18 | 余额显示 0 误导用户 | 查询失败返回 0 | 返回 `null` + `error` |
| 19 | token 泄漏 | 日志/错误消息带凭据 | 只记录账号 id/状态码 |
| 20 | 用量面板不渲染 | usage 缺 `totalTokens` | 走兼容层合成；marker 防回退 |

---

## 14. 模板选择

| 模板 | 登录 | 签到 | 协议 | 适合 |
| :--- | :--- | :--- | :--- | :--- |
| **MiniMax** `minimax-*` | 设备码 + PKCE | 状态 + 领取 | Anthropic Messages | **首选起点**，现代 OAuth、结构最完整 |
| **LobsterAI** `lobsterai-*` | 浏览器 state + 轮询 | 每日登录奖励 | OpenAI 兼容 sidecar | 浏览器授权 + 纯 HTTP 上游 |
| **Qoder** `qoder-*` | 设备码 + WASM 签名 | 活动列表 + 领取 | 加密端点 | 协议复杂、多区域、活动制 |
| **Loomy** `loomy-*` | 微信扫码 / 短信 | `first-login` 额度 | OpenAI 兼容 | 扫码/短信登录 |
| **Gemini** `gemini-*` | 本地回调 OAuth | 无 | Cloud Code Assist | 标准 OAuth 回调 |
| **ZCode** `zcode-*` | 浏览器 + captcha | 有，但每次要 captcha | Anthropic Messages | 只在没有替代方案时参考 |
| **Cline** `cline-*` | 浏览器 OAuth | 无 | OpenAI 兼容 | 纯推理 + 余额 |

建议：先抄 MiniMax 的 product/auth/credits 结构，再按目标上游替换端点与信封；不要从最大的 TRAE/Qoder 开始。

---

## 15. 交付定义（DoD）

- [ ] 产品常量、兜底模型、端点齐全，无编造能力
- [ ] 浏览器登录可用，返回 URL 不阻塞，取消能 abort
- [ ] 凭据只在完整后写入；失败删除占位账号
- [ ] 续期按 ref 执行，`expiresAt` 回写账号池
- [ ] `listModels` 无账号返回 `[]`；`listAllModels` 同步
- [ ] 一次真实推理 + 工具调用通过；错误不静默
- [ ] `credits.balances` 已实现（如加了客户端能力）
- [ ] `credits.status` 如实返回或 `null`（如标了 `status: true`）
- [ ] `credits.claimAll` 幂等、`coversToday` 正确
- [ ] `account.create`、`account.refresh`、`account-probe` 三个分派都加了
- [ ] store 前缀表、客户端 provider 表、`modelAdapters`、RPC 形参同步
- [ ] 备份导出/导入能恢复该渠道账号
- [ ] `scripts/channel-*-test.mjs` 全绿
- [ ] `pack.js` / `business.mjs` / `client.js` 的 `--check` 通过
- [ ] 安装到 profile 并重启后，真实账号完成登录→模型→推理→签到闭环
- [ ] 协议笔记已落盘，未记录任何 token

---

## 附录 A：最小骨架

### A.1 产品

见第 5 节。

### A.2 登录

见第 6.2 节。

### A.3 适配器

```ts
export interface XxxAdapterOptions {
  credentialRef: CredentialRef
  resolveCredential: (modelId?: string) => Promise<XxxCredential | undefined>
  refresh: (accountId?: string) => Promise<void>
  fetchRemoteModels?: () => Promise<readonly XxxRemoteModel[]>
  accountPool?: AccountPool
  product?: XxxProduct
}

export class XxxAdapter extends LlmAdapter {
  providerInfo(provider: string): LlmProviderInfo {
    return { id: provider, name: XXX.displayName }
  }

  listAllModels(): readonly { id: string; name: string }[] {
    return (this.remoteModels ?? XXX.fallbackModels).map(m => ({ id: m.id, name: m.name }))
  }

  async listModels(): Promise<readonly LlmModelInfo[]> {
    if (!await providerCatalogVisible(this.options.accountPool, XXX.id)) return []
    const all = await this.loadModels()
    return all.map(m => ({ provider: XXX.id, id: m.id, name: m.name, inputModalities: m.supportsImage ? ['text', 'image'] : ['text'] }))
  }

  async resolveModel(provider: string, model: string): Promise<LlmResolvedModelInfo> {
    const entry = (await this.loadModels()).find(m => m.id === model)
    const resolved: LlmResolvedModelInfo = { provider, id: model, name: entry?.name ?? model }
    if (entry && entry.contextWindow > 0) resolved.context = { contextWindow: entry.contextWindow }
    if (entry && Number.isSafeInteger(entry.maxTokens) && entry.maxTokens > 0) resolved.defaultMaxTokens = entry.maxTokens
    return resolved
  }

  async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    let credential = await this.options.resolveCredential(options.model)
    if (credential === undefined || isExpired(credential)) {
      await this.options.refresh()
      credential = await this.options.resolveCredential(options.model)
    }
    if (credential === undefined) throw new LlmError('凭据未配置，请先登录', 'AUTH')
    // fetch + SSE；失败抛 LlmError；usage 带 totalTokens
  }
}
```

### A.4 RPC 分支

```ts
} else if (provider === XXX.id) {
  const started = await xxx.startLogin({ refName })
  await pool.addAccount({ id, provider: XXX.id, nickname: id, enabled: true, credentialRef: refName, refreshable: false, createdAt: Date.now() })
  started.result.then(async credential => {
    await xxx.persistLogin(credential, { refName })
    await pool.updateAccount(id, {
      nickname: xxxDisplayNickname(credential, id),
      expiresAt: xxxCredentialExpiresAtMs(credential),
      refreshable: isXxxRefreshable(credential),
    })
  }).catch(error => {
    ctx.logger.warn(`[channel-pack] ${XXX.id} login failed for ${id}: ${String(error)}`)
    void pool.removeAccount(id).catch(() => {})
  })
  return { ok: true, value: { accountId: id, loginUrl: started.loginUrl } }
}
```

### A.5 客户端行

```js
{ id: 'xxx', name: 'XXX', org: '厂商', accent: '#123456', note: '浏览器登录 · 每日签到', login: 'browser' }

xxx: { claim: true, status: true },
```

### A.6 测试

在 `scripts/channel-credits-rpc-test.mjs` 的 `providers` 数组加 `'xxx'`，并为 `fetch` fixture 加目标路径；在 `scripts/channel-pack-test.mjs` 的适配器计数/unsupported 矩阵里同步。

---

## 附录 B：现有实现对照

| provider | 登录 | 状态 | 领取 | 协议 | 目录 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `lobsterai` | 浏览器 state + 轮询 | 无（返回 null） | 每日登录奖励 | OpenAI 兼容 | 静态/远端 |
| `qoder` / `qodercn` | 设备码 + WASM | 活动列表 | campaign 逐个领取 | 加密端点 | live + 快照 |
| `trae` | 手机号 + 浏览器 | 有端点（面板 null） | 多步领取 | SOLO | 远端/白名单 |
| `cline` | 浏览器 OAuth | 无 | 无 | OpenAI 兼容 | 远端 |
| `loomy` | 微信扫码 / 短信 | 无 | `first-login` 额度 | OpenAI 兼容 | 远端/兜底 |
| `raccoon` | 手机号 + 浏览器 | 无 | 无 | 自有 | 远端 |
| `minimax` | 设备码 + PKCE | `signin/status` | `signin/claim` | Anthropic Messages | 远端/兜底 |
| `zcode` | 浏览器 + captcha | 无 | 有（captcha） | Anthropic Messages | 白名单 |
| `gemini` | 本地回调 OAuth | 无 | 无 | Cloud Code Assist | 远端 |

---

## 参考

- 登录两阶段与弹窗：`client/src/60-pages/40-channels.js` 的 `startLogin` / `login.poll`
- 领取汇总与单位：`collectClaimResults` 从 `vendor/channel-pack/src/channel-pack-rpc.ts` 导出（第 3 参是 `{ resolve, fetchStatus, claim, precheckStatus?, warn? }`）；类型与金额格式化在 `credits.ts`（`ClaimOutcome` / `computeClaimSummary` / `formatClaimGains`）
- 自动签到：`vendor/channel-pack/src/auto-checkin.ts`
- 适配器注册兼容层：`vendor/channel-pack/src/llm-register-compat.ts`
- 生成物与门禁：`scripts/build-channel-pack.mjs`、`scripts/build-standalone-channels.mjs`、`scripts/build-client.mjs`、`scripts/lib/channel-pack-gate.mjs`
- 协议笔记样例：`vendor/channel-pack/src/minimax-product.ts`、`minimax-adapter.ts`、`minimax-oauth.ts` 的头部注释（全仓没有独立的协议笔记文件，这几个文件头就是格式参考）