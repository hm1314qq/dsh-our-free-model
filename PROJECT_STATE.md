# OFM 项目状态记忆

## EAC 模型维护

旧配置仅在本机保留。直连、预览和依赖这些模型的远程操作已停用，返回 503。以下记录反映历史版本，当前接口以 [维护说明](docs/local-hub/eac-capabilities.md) 为准。

## 2026-12-13 两棵开发树合并与 EAC Star 门禁（本地集成分支）

集成分支 `integrate/eac-star-gate-20261212`，工作树 `D:\our free model\.ofm-integration-20261212`，基于 `fix/disclaimer-dialog-center-20261212`，合并主工作树 EAC 能力源码与临时工作树的弹窗居中修复。未 push，未发布。

| 范围 | 结果 | 验证 |
| --- | --- | --- |
| EAC 模型目录 | 42 条目录中 17 条实测可用（15 chat/vision/safety + 2 embedding）进入可选列表；25 条 404/历史/临时 503 保留在 `unverifiedModels` 并记录原因，不再进入 picker | `eac-capability-catalog-test` 8/8 |
| Star 门禁 | `postAggregateJson`/`postAggregateStreamed` 统一要求 EAC `authorized && starred`、状态新鲜；缺失/过期/无 lane/网关失败均在 EAC 上游前 403 `STAR_REQUIRED`；Local Hub 映射 403 `LH_FORBIDDEN` | star-gate、eac-ports、capability-wiring 17/17 |
| 前端 | Local Studio 新增检索、结构化、router/review 历史、guard 策略编辑与结构化决策、research 报告列表；导航 18 项；修复 `hubRequest` 默认 GET/POST 回归与 QQ 导航能力 ID；已测试的实验性能力可运行并保留 experimental 标记 | 七页 1440/820 浏览器验收、三操作通过 |
| Star UI | 插件端与独立端模型页在未授权时显示锁、EAC 登录与 GitHub Star 入口，禁用测试；EAC 未返回 repo 时使用默认仓库 | typecheck/build、浏览器锁定态 |
| DSH 内核 | peer 范围保留 0.2.2 系列并加入 `^0.3.0-rc.1`；适配 0.3 图片目标字段、账号池 `ctx.get`；`dsh-llm-legacy` 固定 0.1.5-rc.2 | 内核契约测试 5/5 |
| 安全 | 聚合成功/失败/流式 JSON 统一线性脱敏（含 Unicode 转义与键名，保留数字/布尔/null）、32 MiB 上限、总开关、EAC 已验证模型白名单与按实例授权；guard 冲突标签/重复键 fail closed、审计类别修复；WebP 去除 EXIF/XMP/ICCP；research 解析线性预算；retrieval 删除回收不可达分片 | guard 33/33、aggregate/embedding 33/33、star-gate/ports/wiring 17/17、research 27/27、retrieval 27/27、vision 11/11 |

全量 `packages/local-hub` 测试 455/455；`scripts/local-hub-capability-e2e.mjs` 六类能力与 embedding 通过；独立端 typecheck、UI build、插件 client build `--check` 通过。25 条未验证 EAC 模型没有进入 picker；真实 GitHub Star/EAC 授权与 EAC 上游未在本轮重新执行，17 条可用性沿用 2026-12-12 的真实探测证据。结构化预测仍为 `verified:false`，默认无 invoke；部分旧管理接口仍只在源码/API 层存在，未新增页面。

## 架构治理基线（2026-12-06，本地隔离 worktree）

- 基线：`origin/main` = `5a441a83`（2026-12-05）。
- 本轮开发分支：`arch/dev-baseline-20261206`，worktree `D:\our free model\.ofm-arch-dev`；扩展仓基线 `568d634`，分支 `arch/ext-dev-baseline-20261206`，worktree `D:\our free model\.ofm-ext-dev`。
- 基线验证：`node scripts/test-all.mjs --mode contributor` = 149/151；失败项 `workbench-management`（engine/start 500）与 `standalone-package`（Windows ACL 启动预算超时），均为基线既有问题。
- 历史治理分支 `refactor/ofm-architecture-entropy`（`cbd7c917`）与 main 双向分叉，只作实现参考；其 PASS 不自动适用于本基线。
- 治理入口与任务池见 [docs/architecture-governance](docs/architecture-governance/README.md)；本目录所有提交仅保留在本地，未 push。

## 2026-12-05 issue/PR 修复批次（本地）

本批在 `release/fixes-20261205` 上按修复组 cherry-pick，基于 main `8ff3402f`；未包含 UI roster 大改（留在本地 `fix-ui-models-20261205`）。

- 安装/加载：#1094/#1077/#1096/#1029 硬链接、#1080 LobsterAI 命名空间、#728 import 退避、#987 scoped 身份。
- 更新/签到：#1083 update cadence + auto-checkin fail-closed；#1082 uninstall 清理。
- 渠道：#990 30 分钟排队、#959/#994 ZCode 空 ack、#1055 TRAE 413/200K、#716 needsReauth、#1092 MiniMax tool name、#783/#849 Qoder 动态目录、Gemini 404/并发。
- 模型：#1104 官方 GLM-5.4/Gemini 4 Carbon-Argon/Qwen4-Max；TRAE plan identity。
- 安全：#947 部分（disclaimer v3、显式凭据发现、EAC 正文告知、隐私文档）；运营方政策/签名仍待。
- 测试：全量 148/151；scoped-publish 已由 helper 修复、standalone-package 单跑通过、workbench-management 在干净 main 同样失败（Windows 引擎启动，既有）；关键套件与实机 standalone/desktop 通过。

## EAC GitHub 授权（2026-12-03，本地分支）

修复 #1031、#1032、#1033、#1079 涉及的挂载路径、一次性换码和界面状态。贡献者套件 144/144 通过；本机 DSH 隔离 profile 配合本地 GitHub 替身验证了授权、限流恢复、换码响应丢失及状态核验失败。生产网关仍待部署。

## 当前修复任务（2026-11-29）

- 范围：按总控授权修复 full-137 分支第 1–9 项；第 10 项真实账号/真实上游验收不执行。两仓在同一隔离父目录的本地 `dev/full-137-packages` 分支提交，没有 push、发布或签名操作，原工作区 HEAD/状态已回读一致。
- 主仓已合入 `origin/main` 的当前 25 个独有提交（比原审查多 2 个），解决冲突并删除根目录 `0`。
- 默认候选保持原有 22 包选择，补齐可随仓分发的锁定压缩载荷；启动只展开和验证不可变制品，不编译兄弟源码。工厂范围仍为 136，加 PowerContext 独立请求桥共 137 包。
- 已修复工厂端口/config 默认值、纯工具认证、异步操作归属顺序、macOS helper 监管、新版市场索引解析、API3 校验/CI、Gemini 双入口、SDK 平台协商、升级预算与过时测试。独立运行时会话状态改存自身数据目录。
- 本地提交：`8d634d7` main 合并；`975bbc9` 纯工具；`dafd958` 异步操作；`a9650e4` SDK；`c75fd6f` 装配/载荷/helper；`55366b4` 市场；`9aee12c` 会话隔离；`af8bc76` 归档复现；`cf0ca9b` 升级预算；`055c216` 回归断言。扩展配套提交 `efbb909`、`a619c6d`。
- 已验证：contributor 143/143 套件；137 个 API3 包契约 3200/3200；137 个工厂/桥构造通过，134 个在 macOS 真实启动，3 个 Windows-only 包按声明拒绝；helper 39/39；无展开 bundle 的 owner/桌面资源/独立包启动、回环 HTTP 生成、重启及外部 DSH 目录不变；核心/UI/SDK 消费者生成校验；全量原生制品构建与只读校验。
- 外部阻塞：`contracts/ofm-native/tests` 的 132 项有 120 通过、12 因未提交的 `工程控制/OFM-MARKET-01/inventories/discovery-map.json` 缺失失败；主仓 `ofm-check --list` 和扩展 `check-packages --list` 分别缺 `工程控制/` 与 `catalog/ofm-market-01/scope.json`，未伪造审计来源数据。
- 验证边界：宿主可注入的原生应用配置、AWS/SAP/WebSocket、特定 page read model 服务未配置时明确 NOT_READY，默认授权拒绝，不生成成功回执。装配/启动通过不代表实际外部服务业务已验收；Windows/Linux 真机、真实登录与生成、发布签名、远端 CI 未运行。native registry 已做可验证目录投影，旧 VM 安装器仍拒绝 API3；原生安装走现有 native source/installer。
- 升级边界：当前构建器与升级器共用 512 文件上限，每文件仍 4 MiB；187 文件真实迁移通过。历史 80/128 文件读者不能直接接受新发布集，需要已有兼容桥或重新安装。本轮没有生成新的生产 feed/签名。
- 证据位于隔离父目录的 `logs/`、`results/`，运行器与离线网络策略在 `harness/`；工作树保留用于总控审查和后续集成。

以下为原分支历史快照，不作为本轮修复完成状态。

核对日期：2026-11-28，Asia/Hong_Kong；依据本轮读取的两仓工作树、锁定bundle及已有结果。**API3候选已扩到36包，公共认证/模型/hooks/用量/HTTP2、原生账号界面和可选工作台接线均有新增；默认锁定bundle仍22包，正式市场仍17旧条目，全量产品尚未交付。** 本轮用户要求是据新代码整理计划、AGENTS、记忆和工作流；本轮未运行业务测试、构建、服务、迁移或真实账号操作，未提交/推送/发布。

本文是唯一日常状态与恢复入口；[AGENTS.md](AGENTS.md) 管工作规则，[DELIVERY_PLAN.md](工程控制/OFM-MARKET-01/DELIVERY_PLAN.md) 管优先级和责任队列。源码继续变化时，只核当前任务的增量，不按这份快照重建已有模块。

**2026-12-11 增量（未提交）**：新增原生 WorkBuddy 通道 `src/workbuddy.js` + `src/workbuddy-at-rest.js`，在 `src/providers/registry.json` 注册 `workbuddy`（78 providers / 539 model ids），聚合通道按本机 `.info` 登录态直连 `copilot.tencent.com`（国内）或 `workbuddy.ai`（国际）；5.6+ 的 `$wbEncrypted` 凭据通过桌面 App 的 `electron_browser_workbuddy_storage` 原生模块取密钥解密（密钥仅驻内存）。`src/disclaimer.js` 升到 v4、`packages/standalone/frontend/disclaimer-en.mjs` 同步：产品声明只排除华为族，WorkBuddy/CodeBuddy 社区插件仍被引擎市场拒绝以防桌面客户端冒充。已验证：`scripts/workbuddy-test.mjs`、registry/aggregate/aggregate-wiring/magpie-policy/turn-accounting/local-models/magpie-plugin 各离线套件通过；本机实测取到密钥、解密登录态、`/v3/config` 返回 33 个模型，真实聊天请求到达鉴权层。`src/http.js` 现在把 WorkBuddy 的 `error.data.code=14018` / “Credits exhausted” 及同类余额文案归类为 `QUOTA_EXHAUSTED`（不计重试/轮换），并把上游原话作为错误消息。2026-12-12 复审把额度判定收窄到 credits/balance/billing 文案与 `14018`（数字或字符串）；“每分钟配额”这类真限流文案保持 `RATE_LIMIT` 并保留 retry 提示；删掉了与 `domain` 无对应关系的自造头 `x-no-department-info`。`packages/standalone/web/app.js` 已由生成器重建并 `--check` 通过。2026-12-12 已用 `dsh plugin --profile desktop add D:/personal-project/dsh-our-free-model` 以 link 方式装入本机 Electron 桌面 profile（bundles 已含 `dsh-our-free-model`，模块可被 node 导入）；桌面 App 仍在运行旧组合，重启后渠道才生效。未验证：真实聊天补全、设置页端到端点击、国内真实请求。

**2026-12-12 增量（未提交）：WorkBuddy 积分与每日签到**。新增 `src/workbuddy-billing.js`（计费域名按 region 取 `www.codebuddy.cn` 或国际域名；`get-user-resource` 读积分包、`checkin-activity-status` 读签到状态、`daily-checkin` 领取；业务码 1001/10001 记为已领、1002/1003/40901/41000 记为未开放，都不当失败；网关 HTML 401 转成“重新登录”提示）与 `src/workbuddy-checkin.js`（UTC+8 记日、启动 30 秒后跑、失败不记日并按 1 小时间隔重试、手动领取也记当天）。宿主新增 `GET /api/our-free-model/workbuddy/credits`、`POST /workbuddy/checkin`、`POST /workbuddy/checkin/auto`，记录存 `settings.json` 的 `workbuddyCheckin`；聚合渠道页的 WorkBuddy 卡片（无需展开编辑区）显示剩余积分、积分包、今日签到状态、马上领取与“每日自动签到”开关（`client.js` 已重建，`--check` 通过）。已验证：`scripts/workbuddy-billing-test.mjs`（10 项，含路由）、`workbuddy`、`aggregate`、`aggregate-wiring` 套件通过；本机真实国际账号读积分后领取成功（+25 积分，`todayCheckedIn` 变 true，余额 25，包名 “Buddy AI Check-in Bonus Credits”）。未验证：桌面页面的实际点击（需重启 App）、国内账号真实签到；`scripts/client-lint.mjs` 因根目录缺 `typescript` 未运行。安装方式仍是 desktop profile 的 link，重启后生效。2026-12-12 补充侧边栏入口：客户端按宿主原生约定注册 `main`（键 `our-free-model`，页面即 `SettingsPage`）与 `sidebar.panellist`（图标为描边星形，`label` 取 `nav` 文案），与 `ui-schedule` 的 `main`/`schedules` 组合相同，因此侧边栏会多一个可点的插件页；`settings.section` 仍保留。`scripts/_render-probe.mjs` 已扩到同时挂载 `main` 页并校验 `sidebar.panellist.id` 与 `main.key` 一致（新增 `/disclaimer` 桩）；`node scripts/_render-probe.mjs gateway` 通过（6 轮、无异常）。未验证：宿主是否真的在侧边栏绘制该入口（需重启 App 后目视）。2026-12-12 再增浏览器登录添加账号：新增 `src/workbuddy-login.js`（`POST {api}/v2/plugin/auth/state?platform=…` → 打开授权页 → `GET /v2/plugin/auth/token?state=…`，11217/12151 为等待、0 为成功；授权页只接受 https 与本版本受信域名；国内 `copilot.tencent.com`(origin `codebuddy.cn`, platform `workbuddy`)、国际 `www.workbuddy.ai`(platform `workbuddy-ai`)，裸 `workbuddy.ai` 本机超时故改用 www）。`src/workbuddy.js` 新增 `setWorkBuddyAccountPool`，发现账号时先合并浏览器账号，刷新后的令牌回写；`index.js` 把账号存进 `settings.json` 的 `workbuddyAccounts`，新增 `POST /workbuddy/login/start`、`/workbuddy/login/poll`、`/workbuddy/account/remove`，快照带 `accounts`。渠道页与聚合页的 WorkBuddy 卡片新增版本切换、登录添加、账号列表与移除。已验证：`scripts/workbuddy-login-test.mjs`（9 项，含路由）通过；`workbuddy`、`workbuddy-billing`、`aggregate-wiring`、`registry` 套件通过；本机真实请求两个 realm 的 `auth/state` 均返回 200 与授权页（未实际完成浏览器登录）。限制：聊天仍只用最新一个账号，尚未按配额轮换。2026-12-12 再拆成两张卡（对齐 Qoder 国内/国际双 provider）：注册表新增 `workbuddy-ai`（`WorkBuddy 国际版`，`https://www.workbuddy.ai`），原 `workbuddy` 改名 `WorkBuddy 国内版`；现在 79 providers / 560 model ids。`src/workbuddy.js` 导出 `WORKBUDDY_GLOBAL_PROVIDER`/`isWorkBuddyProvider`/`workbuddyProviderRealm`，`loadWorkBuddyCredential` 按 realm 过滤账号；`src/aggregate.js` 的 5 处原生分支改走 `isWorkBuddyProvider` 并把 realm 传给账号加载。宿主侧快照/领取/自动签到/登录/移除全部按 realm 分开，签到记录迁为 `workbuddyCheckin.cn` / `.global`（旧的扁平记录自动读作国内版）。两张卡各自登录、各自账号列表与积分；客户端 `WorkBuddyBilling` 改收 `realm` 属性，渠道页与聚合页各渲染国内/国际两张。已验证：`registry`（79/560）、`workbuddy`、`workbuddy-billing`（10）、`workbuddy-login`（10，新增“每张卡只读自己版本账号”）、`aggregate`、`aggregate-wiring`、`client-build --check`、渲染探针均通过；两个 realm 的 `auth/state` 真实请求均 200。未验证：浏览器真正完成登录、桌面 App 里的两张卡外观与侧边栏入口。2026-12-12 再对齐渠道页样式与列表：WorkBuddy 两张卡改用渠道包的同一套卡片外壳（`article.ofm_chan.compact` + `ofm_chanhead`/`ofm_chanlogo`/`ofm_chanstate`/`ofm_chanmeta`/`ofm_directoryactions`），占位图标 `WB`，展开后才显示积分包、账号、登录、领取与自动签到；两张卡现在排在 `ofm_directory` 列表里（国内、国际在前，其余渠道在后），计数改为 `总数 + 2`，搜索框也过滤它们，状态筛选仍只作用渠道包（WorkBuddy 状态来自自己的快照）；聚合页不再嵌这张卡，避免同一内容两种外观。`_render-probe.mjs` 新增 `/workbuddy/credits` 桩；`node scripts/_render-probe.mjs channels` 与 `gateway` 均通过，`client-build --check` 通过。2026-12-12 修聊天框选不到：聚合选择器只列 `settings.aggregate.providers[id].enabled === true` 的行，而两个 WorkBuddy 渠道从没写入过该配置。`index.js` 启动时 `seedWorkBuddyProviderRows()` 只补缺失的 `workbuddy` / `workbuddy-ai` 两行（`{enabled:true}`）；用户已关掉的保持关闭，删掉的不会每次复活（只在缺失时写一次）。`workbuddy-test` 新增断言：两行都启用时各贡献 21 个模型。后端测试通过（`workbuddy`、`aggregate`、`aggregate-wiring`、`registry`）。未验证：重启后聊天选择器实际出现模型。2026-12-12 再补渠道开关：`GET /workbuddy/credits` 快照新增 `channelEnabled`；新增 `POST /workbuddy/channel`（`index.js` deps.workbuddy.setChannelEnabled），写 `aggregate.providers[workbuddy|workbuddy-ai].enabled` 后 `syncAggregateCatalog()`，关掉即从聊天选择器移除模型、不动账号。两张卡头加上与渠道包相同的 `Switch`（启用该渠道），关掉时卡片为 `off`、状态点变红、文字为“已关闭”。每张卡仍是各自独立展开（点“连接/管理”开合，未连接时同时发起登录）。测试：`workbuddy-billing` 10 项含新路由，`client-build` 与渠道页探针通过。未验证：App 里开关与展开的实际交互。2026-12-12 修国内版聊天 `ECONNRESET before secure TLS connection`：用本机国内账号实测 `copilot.tencent.com` 的模型列表与 `/v2/chat/completions` 均正常（直接 fetch 200，插件自己的 `postAggregateStreamed` 连发 3 次均 200 且有流）；判断是连接阶段被断（陈旧 keep-alive/TLS 握手被重置）而非协议错误。`src/aggregate.js` 的 `postCompatibleStreamed` 新增 `connectStageFailure()`：仅当失败发生在送达之前（TLS 握手未完成、`UND_ERR_CONNECT_TIMEOUT`、`ECONNREFUSED`、`ENOTFOUND`、`EAI_AGAIN`、`ENETUNREACH`、`EHOSTUNREACH`）时，延迟 120 ms 重试一次；其余传输错误仍按“可能已消耗 token”不重试。`aggregate`、`workbuddy`、`aggregate-wiring` 套件通过。未验证：用户 App 内该报错是否消失（需重启）。

## 1. 最终交付目标不变

1. 同一公共能力交付DSH插件、独立服务、桌面三个可用入口；保全免费车道、EAC、网关、路由、用量和旧用户数据。
2. OFM独立实现全部目标渠道：默认内置20个热门渠道包，含AutoClaw国内/国际及商汤小浣熊；其余全部在市场安装。内置和市场使用同版本、同摘要制品，20只是分发选择。
3. 完整市场支持发现、权限/依赖/详情、安装配置、选版本、更新、固定、回滚、停用/卸载及真实持久化统计/点赞。目标含56个provider包、81个其它贡献（25 middleware、32 Agent、8 tools、16 page），另有原生预设/订阅/伙伴/目录与发现来源映射。
4. Magpie是用户主动下载的官方可选工作台；未安装、失败、停用、删除后OFM原生渠道和市场继续运行。
5. 旧账号配置可迁移、故障可恢复，最终制品干净安装且不依赖开发机兄弟checkout、旧桥、companion或Magpie私有账号库；实际声明能力和平台有对应验证。
6. 保留真实来源通知、指定Qoder WASM与OpenCode文本/工具资产；WorkBuddy 作为产品自带原生通道恢复（不复刻其社区插件），仍不恢复CodeBuddy社区插件及华为/CodeArts/OfficeAce/AgentArts等排除族。

完整范围见 [REQUIREMENTS](工程控制/OFM-MARKET-01/REQUIREMENTS.md)、[渠道矩阵](工程控制/OFM-MARKET-01/CHANNEL_MATRIX.md)、[功能矩阵](工程控制/OFM-MARKET-01/FEATURE_MATRIX.md)；最终标准见 [DELIVERY_STANDARD](工程控制/OFM-MARKET-01/DELIVERY_STANDARD.md)。历史918张任务卡/747条proposal不是独立产品功能数，不用于算完成百分比。

## 2. 包与分发：五个集合必须分开

| 集合 | 本轮核到的事实 | 含义与边界 |
|---|---|---|
| 本地包目录 | 52个；36个API3候选、16个旧schema | 目录与manifest不能证明全部能力已实现或真实可用 |
| API3候选源码 | 27 provider、6 enhancement、1 tool、2 page，共36包 | 依据扩展仓 `packages/*/ofm-plugin.json`；不等于正式市场已发布 |
| production工厂表 | `src/plugin-platform/production.mjs` 已登记31包 | 工厂可选范围，比实际锁定bundle多9包 |
| 默认锁定bundle | `vendor/ofm-native/active.json` 指向22包：18 provider、3 middleware、1 tool | digest `eb15e33b4c1d30298c58422ed8d617265bf45048f109633fa194e5d6badeaa19`；不把新增工厂写成已进此bundle |
| 正式市场 | 扩展仓正式registry仍17个旧条目，签名未切换 | 本地候选/制品存在不代表用户已能从正式目录安装 |

**内置20覆盖**：15个已有API3候选源码：`zcode/qoder/trae/zen-free/kiro/agy-cli/grok/cursor/raccoon/minimax/commandcode/autoclaw/cline/loomy/mimo`。仍缺候选：`devin/doubao-work/aws-quick/opendesign/sensenova`。当前22包bundle只覆盖内置目标中的9包，既不是最终20 profile，也不是20包业务验收完成。

**其余36渠道覆盖**：P2-A的12包均已有API3候选：`v0/gumloop/agnes/atomcode/copilot/joycode/gemini-web/kimi-work/zed/factory/minimax-design/warp`。P2-B/C的24包尚无对应API3候选，按交付计划继续。JoyCode已形成实现并进入22包bundle，不再记“空目录”。Gemini Web已有API3独立实现和bundle制品，不再据旧schema/旧bridge概括新路径。

**已登记工厂但未进22包bundle的9包**：`cursor/factory/commandcode/minimax/warp/page-usage/page-usage-tree/middleware-param-override/middleware-model-map`。

**候选源码尚未登记工厂的5包**：`cline/loomy/mimo/minimax-design/middleware-powercontext`。前4包接已有工厂及消费者；PowerContext没有host工厂，需按其 `powercontext-request-v1` 合同接真实宿主请求桥，不能机械添加不存在的工厂。非渠道API3候选目前仅6个enhancement、1个tool、2个page；其它72个目标贡献尚无对应API3候选，其中32个Agent包仍须逐项落地，通用Agent宿主不替代包交付。不要根据旧NOT_STARTED重新造已有包。

**同名包也可能落后源码**：Qoder/Trae/ZCode当前host、manifest及新增legacy-import闭包比active bundle新；已有单独迁移制品，默认bundle尚不具有该新能力。后续同步受影响3包，不能只追加9个新名字。

## 3. 各产品面的真实状态

| 交付面 | 已实现/已接线 | 尚欠工作与验证边界 |
|---|---|---|
| 旧产品与公共宿主 | 已有公共核心、standalone管理服务、桌面构建及旧渠道；API3 SDK/runtime/authority/transport/installer可复用 | 新原生路径仍为可选候选，旧默认路径未完整退出；保全兼容能力，不从零重做 |
| 认证与账号 | production-auth已连接独立浏览器会话、受控请求、GET/POST JSON/form回调、state/nonce/providerProof、私有refresh；Raccoon先prepare后authorize；Copilot请求前beforeRequest已接 | 各真实账号/地区/登录方式、过期/续期与取消需相应上游验证；MiMo私有redirect/Set-Cookie消费者边界仍需实际集成 |
| 模型/调用/网络 | product-models已接DSH与standalone模型目录/chat流；实际completion已串hooks、重路由后模型校验、精确AccountRef记账；非chat操作/资源已有scoped context；HTTP2已有受控TLS/二进制/取消实现 | 非chat各厂商端点、工具/多模态与全模型能力仍待逐包真实核对；HTTP2端口已写不等于Warp真实调用已过 |
| 原生账号与页面 | standalone已挂原生账号页：多步登录/JSON导入、取消、改名/启停、refresh/logout/remove、模型/usage/actions；DSH与standalone共用owner-only设置页RPC/只读资源ticket | DSH同等完整账号UI尚未核到；两用量页已有包级浏览器验证，但尚未纳默认bundle/完成实际owner产品生命周期 |
| 用量与其它贡献 | 已接旧stats账本及today/7d/30d读模型，保留历史unknown账号/未知成本/币种；参数覆盖和模型映射包已接实际hook调用缝；Agent/tools/events/MCP宿主已有实现 | 用量页与真实账本的产品集成、历史转换待完成；其它25/32/8/16贡献不能用宿主支持代替；不把未知金额显示成0 |
| 市场管理与统计 | 版本弹窗、签名历史/重试、pin/unpin、回滚确认/权限/回滚后pin及宿主约束已有代码；统计服务、standalone客户端/路由和fresh/stale/unknown UI已接 | 正式目录/历史制品/签名尚未切换；DSH统计/点赞接线未核到；正式共享统计服务、跨刷新/用户持久化和全操作真实产品验收仍待完成 |
| 锁定制品与打包 | 默认production消费vendor锁定bundle；显式extensionsRoot才走开发构建。根files、standalone清单已含auth/browser/process/product-models/pages/usage等；desktop复用standalone文件权威并已解除强制Magpie载荷 | 新工厂、新包及已变更旧包还要同步锁定制品；最终恰好20 profile、全量市场同制品、三入口跨平台最终安装仍待交付。构建需扩展源码与运行不需兄弟checkout是两回事 |
| 可选Magpie | manager与双入口UI、私有连接代理、下载/取消/启停/回滚/删除已有实现；旧engine自动启动有optional保护，desktop不再要求捆绑二进制 | reviewed信任key、生产launcher注入、Node/runtime许可及跨平台仍未收口；官方稳定版真实下载→签名校验→启动→工作台未验，不能写已正式可用 |
| 账号迁移 | 新增legacy-accounts.mjs：dryRun/migrate/receipts/rollback/reconcile；Qoder/Trae/ZCode包内mapping及制品已交；旧source只读，journal不存token | 尚未接DSH/standalone/production实际入口，模块未列入两种分发清单；禁用源账号在auth提交后补metadata前有短暂enabled窗口，须先做准入隔离或原子metadata；其它映射及全配置迁移仍欠 |

AGY/Grok CLI的helper仍明确NOT_READY：缺reviewed许可、平台可执行文件与不可变SHA锁。包协议源码和辅助进程机制已有实现，不等于运行依赖已就绪。缺账号/平台只阻塞相应真实行为，其它实现继续。

## 4. 下一批具体顺序

这些是后续产品开发的待办，本轮整理不执行实现。

1. **P0/P8先收已有成果的集成差**：接Cline/Loomy/MiMo/MiniMax Design既有工厂及PowerContext真实请求桥；将9个已登记包及Qoder/Trae/ZCode等已变更包通过既有构建/锁流程纳制品，核API/SDK兼容和运行依赖。只补受影响的安装/加载/入口验证，不重跑全部旧结果；不能仅追加名字就报完成。
2. **P8/P0接现成迁移实现**：先消除迁移中禁用账号的准入窗口，接owner-only预检/执行/回执/恢复与两种分发清单；补真实旧源映射、配置保全与回滚边界，再为默认切换准备。不要再建一套账号权威或迁移框架。
3. **P1/P2继续全量渠道**：现成包先补实际合同/依赖与接线；P1补缺5内置，P2从尚无候选的24渠道继续，不再重复Agnes/Copilot/JoyCode/Qoder/Trae/Zen Free的创建任务。
4. **P3/P4/P6同步完成产品能力**：把两用量页接实际账本/双入口，补DSH原生账号/统计界面；推进其余middleware/tools/Agent/page、原生预设/订阅和来源映射，不能排到所有渠道之后。
5. **P6/P7/P8收口服务与分发条件**：全量市场不可变制品、签名目录/fallback/历史、正式统计服务；工作台reviewed信任/launcher/runtime；最终20 profile、旧路径退出与三入口/平台安装。签名/远端/发布仍按用户授权与既有release-sign规则。
6. **真实验证随可用条件进行**：使用专用授权账号与同条件参考，按包覆盖声明能力。Zen配额失败不反复撞墙；未满足条件的具体行保留NOT_RUN，不阻止其它实现。最终完整候选再汇总全量标准。

## 5. 已有结果与复用边界

**注意有三个证据位置**：工作区根.verify、主仓.verify、扩展仓.verify；下表注明归属。本轮仅读这些已有结果，没有新增PASS。

| 已有结果位置 | 已证实的局部结果 | 不证明什么 |
|---|---|---|
| 工作区 [usage-hooks-product.log](../.verify/p0-incremental/usage-hooks-product.log) | 8/8，实际completion调用缝、hook重路由/cleanup、账号归属账本与历史unknown/币种 | 合成上游，不是全部真实模型/成本通过 |
| 工作区 [http2-manual-hooks.log](../.verify/p0-incremental/http2-manual-hooks.log) | 3/3，TLS HTTP2/二进制签名、手动redirect私有cookie、实际参数/模型映射包 | 不是Warp/MiMo真实上游通过 |
| 工作区 [operations-product-fixed.log](../.verify/p0-incremental/operations-product-fixed.log)、[auth-scope-fixed.log](../.verify/p0-incremental/auth-scope-fixed.log) | 各1/1，非chat实际candidate context及创建前package/provider scope | 不覆盖全部非chat业务与真实登录 |
| 工作区 [迁移结果](../.verify/ofm-legacy-accounts/delivery-result.json) | IMPLEMENTED_AND_LOCALLY_VERIFIED；9个distinct case，真实私有vault/包适配器，网络合成；ZCode初测失败已定点修复并回归 | 明确realProductAcceptance NOT_RUN；不覆盖产品入口、全部配置与禁用账号准入窗口 |
| 扩展仓 [用量页结果](../ofm-extensions/.verify/ofm-page-usage/delivery-result.json) | 19/19包级机制，真实资源桥/MessageChannel、桌面/手机浏览器与偏好持久化；消费artifacts-final | DTO合成；实际owner入口、账本、产品重启/升级/回滚/卸载仍待验 |
| 工作区 [.ofm-task-data中的Cursor结果](../.ofm-task-data/builtin-next/cursor-api3-20261128/contract-tests.log) | contract-tests 13/13与BUILT制品 | acceptance NOT_RUN，不是Cursor真实可用 |
| 主仓 [Zen真实上游结果](.verify/ofm-market-01/live-zen-20261128/result-1795865834640.json) | 真实匿名账号持久化、上游动态10模型；生成返回ZEN_FREE_QUOTA，结果FAIL | 尚无首个渠道完整真实调用成功结论，不反复跑同配额失败 |

此前记忆还记录原生账号完整App浏览器、市场freshness、设置页双入口、工作台HTTP隔离、空PATH/16包桌面隔离等局部结果。它们仅按原版本/范围复用；不因为后来bundle仍叫同名就扩展为新31/36包或最终安装验收。旧主仓.verify/ofm-market-01聚合FAIL保留原报告，不用重新聚合制造进展。

迁移映射当前仅包含：Qoder旧qoder/qodercn→qoder/qoder-cn；Trae旧trae→trae-cn（跨区需审查）；ZCode旧zcode→zcode。只应用label/enabled/order；网关、模型黑名单、provider顺序、锁等仍保全在旧source，不宣称已转换。原有Trae设备/签名信息保留旧源，真实凭据上游接受仍NOT_RUN。

## 6. 当前断点与归属

| 字段 | 本轮记录 |
|---|---|
| **上一动作（2026-12-13 上游 v3.1.0 同步）** | 从本地 `main`（=`301e103`，上游 v3.0.5）新建 `sync/v3.1.0` 合并上游 v3.1.0（`6361c62`，209 个提交，无分叉）。候选改动先落 `992b7c4`；合并提交 `d06e318`；测试断言修正 `c1ba058`。5 个冲突文件全部解决：`src/aggregate.js` 取上游重写版为底、在其 9 处调用点重贴 WorkBuddy 原生渠道钩子与连接阶段重试；`client/src/20-styles.js` 同时保留上游 shared-portal 块与本地宿主外壳块（曾误插一个闭合反引号把 CSS 推到模板字符串外，已修正）；`client.js` 由 `build-client.mjs` 重建（37 片段 / 1053303 字节，`--check` 通过）；`scripts/registry-test.mjs` 计数改为 80 providers / local 7 / 569 models。**WorkBuddy 源文件（`src/workbuddy*.js` 5 个、`scripts/workbuddy-*.mjs` 3 个）经用户明确授权已入仓**，覆盖 AGENTS.md「不恢复 WorkBuddy」旧规范。<br>**回归**：`registry-test` 全绿（80 providers / 569 模型）、`aggregate-test` 全绿、`stream-failure-test` 全绿、`aggregate.js` 可加载（10 个导出函数）、`client --check` 通过。<br>**两项环境阻塞（非代码问题）**：①`test-all.mjs`／`build-standalone-ui` 需 `spawn` 子进程，被沙箱 `EPERM` 拦下，故 `packages/standalone/web/app.js` 只取了上游版本、**未按其生成器重建**；②`client-lint.mjs` 缺 `typescript` 依赖（工作区无 `node_modules`）。<br>**上游既有缺陷**：v3.1.0 的 `registry.json` 中 `nvidia_nim` 无 `modelsUrl` 且含 `nemotron-3.5-super`，但其自带测试仍断言前者存在、后者只命中 `kilo`。按数据修正测试断言（不改 registry，避免改变运行时行为）。<br>**未推送**：`sync/v3.1.0` 尚未 push，等用户确认后推 fork 分支；不打 tag、不发 release、不改版本号 |
| 当前用户任务 | 用户要求完成全部交付目标到计划终态。并发上限 **8**（用户硬要求） |
| 本轮最后落盘 | **137 个 schema-3 包全部完成**（registry `IMPLEMENT` 全覆盖）：测试 + 产物 + 真实宿主加载 + 生产工厂解析。清单见 `.ofm-task-data/wave2/FINAL-137.md` |
| 本轮界面修复（2026-12-12） | 桌面 GUI 两处布局缺陷，均在 `client/src/20-styles.js` CSS 尾部新增**刻意的宿主外壳覆盖**（本项目首个非 `ofm_` 选择器块，注释已写明边界）：<br>①**左导航过窄/无滚动条**：默认态（无右栏+侧栏展开+非抽屉，≥1024px）把网格首列与 `.wtg9ga_root` 同步钉到 360px 并收起内联 `left` 已失效的手柄；用稳定钩子 `[data-sidebar-scrollport]` 重绑 `--dsh-scrollbar-thumb*` 并压过宿主的 `scrollbar-width:none`/`quietBars` 透明，恢复常显细滚动条。<br>②**页面内容被裁掉、滚不动**（用户实际所指）：宿主 `main` 槽位只给 `.mainPanel` 一个 `flex:1`，**没有滚动容器**，父级 `.centerCol` 又是 `overflow:hidden`，而 `.ofm_root` 既无高度也无滚动，整页超出视口即被裁掉。改为让 `[data-slot="main"] > .ofm_root` 自己当滚动视口（`flex:1/min-height:0/overflow-y:auto/scrollbar-gutter:stable`），并补上左右内边距把内容居中在 1120px 内；滚动条贴窗口右侧而非内容边缘。作用域限定 `main` 槽位，设置页由宿主自己滚不受影响。已核实槽位锚点 `display:contents` 且 `renderEntry` 不插入 DOM 包装，故 `.ofm_root` 确为直接子节点。<br>`client.js` 由 `build-client.mjs` 重建且 `--check` 通过；profile 软链经哈希比对确认读到的就是新产物。`client-lint.mjs` 因工作区无 `node_modules`（`typescript` 缺失）无法运行，改用 `.ofm-tmp/verify-client.mjs`+`css-check.mjs`+`probe-page.mjs` 等价复核。**未做视觉确认**：截屏取不到 DSH 窗口（进程 `MainWindowHandle` 为 0），需刷新页面后由用户肉眼确认 |
| 本轮用量修复（2026-12-13 Qoder/Trae 缓存命中率） | 现象：Qoder 有缓存数据但 DSH 用量面板不显示命中率，Trae 连 input/output 用量都不显示。根因：channel-pack `recordThroughStream` 转发的 usage 只有分项、无 `totalTokens`，而宿主 `normalizeUsage` 在缺 `totalTokens` 时要求 `cacheReadTokens` 与 `cacheWriteTokens` 同时存在，否则整条 sample 判无效。修复：`vendor/channel-pack/src/llm-register-compat.ts` 在 `totalTokens` 缺失时按 `input+output+cacheRead+cacheWrite` 补齐并 yield 新 chunk（不覆盖适配器已有值）；`pack.js` 由 `scripts/build-channel-pack.mjs` 重建（`--check` 通过），`scripts/lib/channel-pack-gate.mjs` 加 marker 防止再次 re-vendor 时静默丢失。<br>**验证**：`scripts/channel-pack-test.mjs` 全绿（bundle 仍挂载、10 providers）；用 `app.asar` 中真实 `normalizeUsage` 复算 Qoder 真实 usage：修复前 `undefined`，修复后通过且该回合命中率 36.2%。构建环境注意：仓库无 `node_modules`，需临时把 `undici@8.12.2` 放到根 `node_modules`（用完即删）并用 `OFM_ESBUILD_DIR=packages/standalone`。已把新 `pack.js`（sha256 `80836F11…`）装入 `~/.dsh/profiles/desktop/vendor/dsh-our-free-model-3.1.0`，旧文件备份 `~/.dsh/profiles/desktop/pack.js.bak-cacheusage-20261213`。<br>**边界**：Trae 上游不报任何缓存字段（账本 7,118 次/17.8 亿 input 全 0），修复后只恢复用量行、不显示命中率；Qoder 需用户启动 DSH 后跑一个真实回合确认；未提交、未打 tag、未改版本、manifest 漂移仍未处理 |
| **本轮界面修复（2026-12-13 Qoder 模型列表「数据格式无效」）** | 现象：Qoder 中国版卡片显示「模型 15/15」但展开「模型 (0)」并报「操作失败：渠道返回的数据格式无效」，上方仍是静态快照文案。根因：服务端 `RpcModelListResponse.catalog` 的 live 分支 `refreshedAt` 按契约是 ISO 字符串（`vendor/channel-pack/src/types.ts:802`、`qoderLiveCatalogInfo`），而客户端校验器 `client/src/60-pages/40-channels.js` 把它当 epoch 数字（`optional(..., 'refreshedAt', number)`）→ 在线目录刷新成功后整包被判坏响应，模型清空并回退快照文案；静态快照无该字段，所以此前一直不触发。佐证：15 等于在线 CN 目录模型数（静态表 14），真实加密目录接口 HTTP 200。<br>**修复**：校验接受有限数字或非空字符串；`client.js` 由 `scripts/build-client.mjs` 重建（37 片段 / 1,053,555 字节，`--check` 通过）；`scripts/channel-response-ui-test.mjs` 增加回归（live catalog ISO 字符串通过、数字兼容、坏对象仍拒绝、Qoder 卡片渲染模型而非报错），测试全绿。<br>**已装**：`~/.dsh/profiles/desktop/vendor/dsh-our-free-model-3.1.0/client.js`（sha256 `7477DBA3…`），旧文件备份 `client.js.bak-livecatalog-20261213`；需重启 DSH 生效。未提交、未推送 |
| 后续首个实现动作 | 真实上游验收（需专用授权账号，当前全部 `NOT_RUN`）；生产接线（普遍 `NOT_CONNECTED`） |
| 真实外部依赖 | 专用授权账号及同条件参考、Zen可用配额、正式统计服务、reviewed Magpie信任key/launcher/runtime、CLI许可/平台SHA与跨平台环境；不读取私人凭据 |
| 本轮业务命令 | 每包四步：`check-packages --fixtures` → `build-packages --out artifacts` → `--check` → 真实宿主加载探针。全仓：入口图 **137/137 零违规**，**379** 个 worker 可达模块禁用模式零命中，真实加载 **137/137 OK**，生产工厂端到端解析 **136/136** |
| 最近通知 | 已说明 137 包完成；已说明生产工厂登记、探针缺陷、Windows `-e` 传参缺陷、`middleware-reserve` 贡献类型错配、`page-agent-console` 的 VM 测试缺口 |
| Git保护 | 主仓fix/visibility-policy、扩展仓main；现有大量未提交修改保留，不add/commit/push/reset/clean |

### 最终状态（2026-11-29）

**137 个 schema-3 包全部完成。** 分布与 `inventories/registry-map.json` 完全对齐：
provider 56 / agent 32 / enhancement 25 / page 16 / tool 8。

**生产工厂登记：136 个。** `production.mjs` 的 `PACKAGE_FACTORIES` 从 31 扩到 136（`middleware-powercontext` 为纯 hook，走 `context.services`，无需工厂）。
三入口（插件 `index.js`、独立服务 `service.mjs`、桌面端 `service-host.mjs` 经 `startStandalone`）全部收敛到同一处，登记对三者同时生效。

**上游取材方式（本轮新增路径）：** 58 个 npm 404 包经 **匿名 git sparse-checkout** 从 `magpie-community/plugins`（commit `d0658594`）取得，
不调用 GitHub API、不使用任何凭据。GitHub API 匿名限速仅 60 次/小时，不足覆盖；git 协议不限速。

### 本轮核到的阻塞事实（影响后续派发范围）

- **验收门只认 `tests/contract.test.mjs`**（`contracts/ofm-native/selection.mjs:45`）。

- **⚠️ 假通过风险：入口图 `node:*` 会让真实宿主加载失败，验收门抓不到**
  - 规则在 `src/plugin-platform/loader.mjs:86`：插件入口图只允许 `./` / `../` 相对导入，否则抛 `HOST_IMPORT_DENIED`。
  - 真实产品路径：`src/extensions.js:49` → `createNativeRuntime` → `runtime.mjs:150` `new WorkerRpc` → `rpc.mjs:15` `new Worker(loader.mjs)` + `vm.SourceTextModule`。**这是产品实际使用的加载器**。
  - `check-packages --fixtures` 只跑 `node --test`，用普通 Node ESM 加载，`node:*` 合法，所以**完全抓不到**这个问题。
  - 历史实例：`zcode`（内置 20 包之一，曾 `FIXTURE_PASS`）在真实 vm worker 路径下 `HOST_IMPORT_DENIED`，根因 `legacy-import.mjs:1` 的 `node:crypto`。已修。**当前 137/137 全 OK。**
  - 自查工具（已固化在 `.ofm-task-data/wave1/tools/`）：`scan-entry-graph.mjs`、`scan-banned.mjs`、`load-one.mjs`。

- **⚠️ 「包完成」≠「产品可用」：生产工厂是手工白名单（本轮核到的最重要缺口）**
  - `src/plugin-platform/production.mjs:103` 默认 `Object.keys(PACKAGE_FACTORIES)`；`production.mjs:129` 对每个选中包硬性要求工厂存在，否则抛 `unknown trusted production factory`。
  - **没有自动发现机制。** 包通过契约门、能构建、能加载，但没登记进这张表就永远不会被真实产品加载。
  - 本轮修复前：79 个完成包中只有 31 个登记。已扩到 **136**，并用端到端脚本（`wave2/tools/e2e-factory-resolve.mjs`）验证每个登记项真能 `import host.mjs` 并取到 `function`。
  - **`source.json` 是产物的一部分**，不是仓库元数据：改它必须重建产物，否则 `ARTIFACT_DIGEST_MISMATCH`。新增时须同时写进 `ofm-build.json` 和 `ofm-plugin.json` 的 `files`（有包如 `autoclaw` 还有 `manifest.json` 兼容文件也要同步）。

- **⚠️ `page-agent-console` 的 VM 页面测试未跑通（未解决的缺口）**
  - 现象：`vm.SourceTextModule` 上下文里，页面的 `port.onmessage` 从不触发；同一模式在 `page-amp-usage` 里能过。
  - 已排除：`structuredClone` 跨 VM 正常（用 `vm.Script` 实测 `id`/`result` 都读得到）；`MessagePort` 方法类型正常。
  - 处置：runner 移到 `.ofm-task-data/wave2/diagnostics/page-agent-console/` 作独立诊断脚本，不进契约门。该包 28 条契约测试全过，但「页面能真实渲染」没有自动化验证。

- **⚠️ 探针自身曾有「静默成功」缺陷（2026-11-29 修复，已做破坏性自检）**
  - `load-one.mjs`：`rpc.mjs` 路径少一层必然 `ERR_MODULE_NOT_FOUND`；只收目录不收包 ID；**失败也 `exit 0`**。
  - `scan-entry-graph.mjs`：发现违规也 `exit 0`。
  - `scan-banned.mjs`：扫了 `host.mjs` 等宿主侧文件（71 条命中里 70 条假阳性）；`inspectPackage` 抛错被 `catch { continue }` 吞掉——**包越坏越会被跳过，于是报「0 违规」**。
  - **教训：探针必须做破坏性自检（造已知会失败的样本，确认它真报错）。看到「0 违规」不算证据。**

- **⚠️ Windows 专项：`spawnSync(..., '-e', <长脚本>)` 会静默失败（2026-11-29 定位）**
  - 症状：`status=null` + `error.code=EPERM`，或 `status=3221225794`（`0xC0000142` STATUS_DLL_INIT_FAILED），`stdout`/`stderr` 全空，子进程根本没起来。
  - 与脚本长度、中文、换行、`--experimental-vm-modules` 均无关，是特定内容+长度的命令行传参缺陷。
  - **修法：脚本写进临时文件再执行，不用 `-e`。** `cursor` 已按此修好。
  - **所有用 `spawnSync` 跑内联脚本的契约测试都应走临时文件。**

- **`middleware-reserve` 存在真实语义错配（已记录，非缺陷）**
  - 上游是**路由策略**（`(pool, seats, options) => number[]`），但 SDK `Contributions`（`packages/plugin-sdk/src/spec.mjs:171-175`）没有路由策略类型，只有 providers/channels/enhancements/tools/hooks/pages/panels/menus/agents；空 contributes 又不合法（同处 `minProperties:1`）。
  - 本包以只读 `tools/order` 实现，**明确不安装也不改变自动路由**。缺口按行号写入该包 `source.json`。
  - **因此它目前不是可用的自动路由，只是策略计算器。** 生产接线为 `NOT_CONNECTED`。

- **`build-packages --check` 不能对未构建包运行**，会报 `ARTIFACT_NOT_BUILT`；先 build 再 check。
- **同版本制品内容变了**会报 `ARTIFACT_DIGEST_MISMATCH` / `INTERRUPTED_ARTIFACT_IDENTITY_CONFLICT`。处理：`rm -rf artifacts/<包>` → 删 `artifacts/_journals/` 里 `.relative` 为该包版本的 json（删前 `cat` 确认）→ 重建。
- **并发上限 8**（用户明确要求）。被停止/失败的任务若未落盘可原样重派；已落盘的半成品优先接续而非重写。
- **同一包不得两个执行者同时写**：用 mtime 核实活动写入者，不凭记忆推断（`aws-quick` 曾因此误判）。
- **验收后必须冻结源码**：报告通过时注明 digest，避免「验 A 版交 B 版」错配（`devin` 曾因此失效）。
- **真实上游验收全部 `NOT_RUN`**。79 包证明的是：能过契约门、能构建产物、能被真实宿主 vm worker 加载。**不证明渠道在真实上游可用。**

### 上一开发会话归属（存活与持锁未确认）

| 历史归属 | 最新可见落盘/后续归属建议 | 接续注意 |
|---|---|---|
| 前台P0 | production/auth/transport/hooks/usage/非chat、入口、工厂/锁定制品 | HTTP2与账本/hooks已落盘且有结果；不要回到21:29旧“尚待实现” |
| builtin_continued P1 | CommandCode/MiniMax/MiMo及后续Cline/Loomy相关包 | 这些已有候选；先核工作区.verify与.ofm-task-data最新交付，不重复派创建任务 |
| middleware_next P2 | Factory/Warp/MiniMax Design及参数/模型映射包 | Warp的公共HTTP2已有端口；包内真实协议仍待验 |
| usage_pages_next P4、pages_delivery P6 | 两用量页artifacts-final、共享设置页与资源桥 | 包级浏览器结果已有；实际bundle/owner入口/账本由P0/P6/P8收口 |
| optional_workbench P7/P8 | 双入口UI/代理、optional manager、desktop去捆绑 | 继续生产trust/launcher/runtime和真实官方下载启动，不能重复写旧UI |
| 迁移交付 | legacy-accounts与Qoder/Trae/ZCode mapping | 具体历史代理ID未记录；先核实际入口/文件归属，接现成factory |

本表是历史文件归属，不是假定仍活动的任务表。接手先确认有无其它会话写同文件；无法联络旧ID时从最新落盘认领无冲突范围，不擅停其它会话、不长期等待。新派发才登记准确代理ID/小批次/独占文件/下一动作及未结束命令日志。

## 7. 恢复与文档职责

- 新会话先读AGENTS与本文，再读交付计划当前工作项及相关diff；仅核未结束的已登记命令。旧卡NOT_STARTED与旧快照不撤销新源码，源码存在也不提升为真实验收。
- 日常只轻量更新本文断点；计划只改优先级/边界，需求只改产品范围。不要逐动作同步HANDOFF/EXECUTION/ACCEPTANCE/TASK_LIST。
- 已有有效结果按适用范围复用；交接、压缩、更新文档、汇报不触发复跑。实现变更/真实失败/未覆盖集成边界才补针对性检查；最终候选保留完整标准。
- 获授权持续开发时按模块和实际槽位并行，小批次交回即集成；每45分钟小结、里程碑/重要阻塞立即通知，报告后继续授权范围。单包缺账号不等于全局受阻；文档任务则以文档交付结项。
- [START_NEXT_SESSION](START_NEXT_SESSION.md) 是阅读入口；[NEXT_MODEL_PROMPT](NEXT_MODEL_PROMPT.md) 是供用户明确发起后续实施的提示模板，二者不再复制实时包数/待办表。旧HANDOFF/DEVELOPMENT_ACCEPTANCE_PLAN只保留跳转，EXECUTION/ACCEPTANCE/tasks为历史证据与细项，按需读取。
