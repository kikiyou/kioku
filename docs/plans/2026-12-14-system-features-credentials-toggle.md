# 系统功能开关与托管凭据可配置 计划（Kioku）

> 一个主题一份计划，覆盖从决策到收尾的全过程，持续勾选。
> 状态：进行中　　开始：2026-12-14　　负责人：用户 / agent
> 全部完成后，在文件第 1 行补充归档说明（`> 归档于 YYYY-MM-DD（已完成）：…`），用 `git mv` 移至 `docs/archive/plans/`（保持原文件名不变），并在 [docs/archive/README.md](../archive/README.md) 中补登记索引。

## 状态总览

更新于 2026-12-14：阶段 1–4（Kioku 契约、服务端、管理界面、门禁冒烟与 `kioku-plugins` CLI/缓存自愈及双仓端到端联调）均已完成；当前推进阶段 5（文档同步、双仓 PR 与代码审查）。

| 阶段 | 进度 | 状态 | 结束标志 |
|---|---|---|---|
| 1 · 契约与服务端核心 | 7/7 | 已完成 | `system/features.ts` 持久化与并发锁、全接口 `403` 门禁、MCP/引导裁剪、密钥/授权/TOCTOU 防护、对称 `transfer` 契约、扁平审计与全量单测/集成测试通过 |
| 2 · 管理界面与初始化引导 | 8/8 | 已完成 | 超限文件前置拆分、`/setup` 系统功能分组、设置「接入 › 系统功能」、`⌘K` 与全部关联页去噪及缓存清理、三语词典与前端单测全绿 |
| 3 · Kioku 全量门禁与预览走查 | 3/3 | 已完成 | `scripts/check.sh` 全绿，真实构建产物下核心交互与深浅色走查通过 |
| 4 · `kioku-plugins` CLI 与缓存自愈适配 | 5/5 | 已完成 | CLI 解析 `whoami.features`、TUI/status/doctor/handshake 展示、`cred set` 探 `whoami` 早失败、`openclaw`/`omp` 缓存自愈、`scripts/check.sh` 全绿与双仓联调通过 |
| 5 · 文档同步、审查与收尾归档 | 3/4 | 进行中 | `docs/design.md` / `AGENTS.md` 同步、双仓 PR（先 `kioku` 后 `kioku-plugins`）经 CI 与代码审查待合入、合入后归档本计划 |

## 决策摘要

| # | 决策 | 采纳 | 可推翻条件 |
|---|---|---|---|
| 1 | 持久化与模块落点 | 复用 `settings` 表新增键 `features`（`{ credentials: boolean }`），零 DDL；既有无键实例默认 `{ credentials: true }`；代码落于既有目录 `apps/server/src/system/features.ts`（不新建一级目录） | 未来需要多租户或按角色拆分功能位时 |
| 2 | 初始化引导落点 | 放 `/setup` 第 2 步「创建管理员」下方，设独立**「系统功能」**分组，首项「托管凭据」**默认启用**，支持后续扩展其他模块 | 未来初始化步数重组时 |
| 3 | 设置页落点 | **方案 B**：在设置页「接入」分组下新增独立项**「系统功能」**（`/settings/features`），三组构成 `2 / 4 / 4`；左轨微标零请求直接复用 `me.features.credentials` | 后续系统功能演变为独立顶层配置中心时 |
| 4 | 停用后数据与主密钥策略 | 停用仅隐藏界面与拒绝接口，**不删除** `credentials` 表数据；启动期 `prepareMasterKey` 与轮换重封照常校验休眠密文，且 `KIOKU_MASTER_KEY` 继续保护模型渠道 API Key；`hasMasterKey = false` 时仍允许自由切换开关 | 若未来取消模型渠道密文加密（当前否决） |
| 5 | 凭据与导入导出停用状态码 | 凭据接口与显式传 `includeCredentials: true` 的 `transfer` 端点统一返回 **`403`** + `{ error, code: 'credentials_disabled' }`；严禁返回 `404`（避开旧版 `kioku cred ls` 404 探测），拦截放在 handler `try` 块前避免污染 `audit_logs` | `kioku-plugins` 废弃 `404` 旧服务端探测逻辑后 |
| 6 | 密钥签发、编辑、轮换与 `whoami` 语义 | 停用期间新建密钥（`POST /console/keys`）、审批（`device/grants/approve`）与**领票落库（`device/token` 事务内防 TOCTOU）**强制落 `canResolveCredentials = false, canRevealCredentials = false`；`PATCH /console/keys/{id}` 停用态省略两字段保留原值、允许置 `false` 撤权、禁止 `false -> true` 提权（返 `403`）；`rotate` 仅换 secret、保留原权限位（停用态由运行态全面拦截，重开无损恢复）；`GET /v1/whoami` 返回有效权限值 + 可选 `features` | 客户端全量升级且不再兼容旧版 `whoami` 解析时 |
| 7 | `kioku-plugins` 变动边界与发布顺序 | `GET /v1/health` 不暴露 `features`，仅随 Bearer `GET /v1/whoami` 返回；8 个动态 MCP 插件、`hermes`、`astrbot` 与 `packages/core`（9 份 `lib/` 副本）零必改；仅更新 `@kioku-memory/cli` 与 `openclaw`/`omp` 缓存自愈；双仓发布顺序为**先 `kioku`、后 `kioku-plugins`** | 后续新增需客户端侧提前感知的系统功能时 |

## 需要你手动做的事

编号 `U01…` 只在本计划里用，代码和注释不引用。

### U01　确认评审修订后的计划并授权开始编码

- **在哪**：当前对话
- **操作**：确认独立评审修订后的边界与裁剪项无遗漏
- **验证**：回复确认开始
- **回滚**：无改动
- **告诉 agent**：确认按修订后的计划开始实施

## 分阶段任务

### 阶段 1 · 契约与服务端核心（`kioku`：`packages/contracts`、`apps/server`）

- [x] **1.1 契约定义（`packages/contracts`）**
  - 文件：[settings.ts](/Users/lm/Documents/code/kioku/packages/contracts/src/settings.ts)、[auth.ts](/Users/lm/Documents/code/kioku/packages/contracts/src/auth.ts)、[setup.ts](/Users/lm/Documents/code/kioku/packages/contracts/src/setup.ts)、[audit.ts](/Users/lm/Documents/code/kioku/packages/contracts/src/audit.ts)、[index.ts](/Users/lm/Documents/code/kioku/packages/contracts/src/index.ts)
  - 内容：
    - 新增 `CREDENTIALS_DISABLED_CODE = 'credentials_disabled'`、`InstanceFeatures`（`{ credentials: boolean }`）、`DEFAULT_INSTANCE_FEATURES`、`FeaturesSettingsResponse`（`{ features, storedCredentialCount }`）、`UpdateFeaturesRequest`；
    - `MeResponse` 新增 `features: InstanceFeatures.default({ credentials: true })`（降低前端存量测试扩散）；`WhoAmIResponse` 新增可选 `features: InstanceFeatures.optional()`；`SetupRequest` 新增可选 `features: InstanceFeatures.optional()`；
    - `AUDIT_ACTIONS` 新增 `'settings.features_update'`（`category: 'config'`、`targetType: 'settings'`），同步补充 contracts 单元测试。
- [x] **1.2 实例功能存取模块与 `buildMe` / `setup` 接线**
  - 文件：新建 `apps/server/src/system/features.ts`（沿用既有 `system/` 目录）；修改 [me.ts](/Users/lm/Documents/code/kioku/apps/server/src/auth/me.ts)、[setup.ts](/Users/lm/Documents/code/kioku/apps/server/src/routes/setup.ts)
  - 内容：
    - 实现 `loadInstanceFeatures(db)`（缺省回退 `{ credentials: true }`）、`saveInstanceFeatures(tx, next)`、`isCredentialsEnabled(db)`、`countStoredCredentials(db)`；
    - `POST /v1/setup` 创建首个管理员时，若传入 `body.features` 则同事务写入 `settings.features`；
    - `buildMe` 返回 `features`（不进 `transfer` 导出包）。
- [x] **1.3 设置读写接口与扁平安全审计**
  - 文件：[routes/settings.ts](/Users/lm/Documents/code/kioku/apps/server/src/routes/settings.ts)、[audit/sanitize.ts](/Users/lm/Documents/code/kioku/apps/server/src/audit/sanitize.ts)、`apps/server/src/i18n/messages/*`
  - 内容：
    - 新增 `GET /v1/console/settings/features` 与 `PUT /v1/console/settings/features`；
    - `PUT` 事务内加 `pg_advisory_xact_lock(hashtext('kioku:settings:features'))` 后读取 `before` 并比较 diff：无变更不写审计，有变更同事务记录 `settings.features_update`（`targetType: 'settings'`、`targetId: 'features'`）；
    - `AUDIT_META_ALLOWLIST['settings.features_update']` 设为扁平白名单 `['changedFeatures', 'prevCredentials', 'nextCredentials']`（严禁传嵌套对象，防止被 `sanitizeFieldValue` 丢弃）；
    - 服务端三语错误键遵循现有前缀统一命名为 `cred.featureDisabled`。
- [x] **1.4 单一工具判定源、MCP、Lifecycle 引导与 `whoami` 收口**
  - 文件：[toolset.ts](/Users/lm/Documents/code/kioku/apps/server/src/credential/toolset.ts)、[mcp/server.ts](/Users/lm/Documents/code/kioku/apps/server/src/mcp/server.ts)、[mcp/credentialTools.ts](/Users/lm/Documents/code/kioku/apps/server/src/mcp/credentialTools.ts)、[routes/mcp.ts](/Users/lm/Documents/code/kioku/apps/server/src/routes/mcp.ts)、[lifecycle/handlers.ts](/Users/lm/Documents/code/kioku/apps/server/src/lifecycle/handlers.ts)、[lifecycle/lifecycle.ts](/Users/lm/Documents/code/kioku/apps/server/src/lifecycle/lifecycle.ts)、[routes/whoami.ts](/Users/lm/Documents/code/kioku/apps/server/src/routes/whoami.ts)
  - 内容：
    - `credentialToolset(key, { credentialsEnabled })` 关闭时恒返回 `{ list: false, save: false, reveal: false }`；
    - `POST /v1/mcp` 与 `POST /v1/lifecycle/event` 读取 `features.credentials` 并透传：关闭时不注册 3 个凭据 MCP 工具，`session.start` 与 `initialize.instructions` 去除凭据指引、自动回落到 `guidanceNoPlaintextSecret`（并顺手调整 `guidanceWrite` 停用态不提及凭据）；
    - `routes/mcp.ts` 增加 `credentialsEnabled &&` 守卫：停用态老缓存客户端误调 `kioku_*_credential` 仅走 `stdout` `access.denied`（带 `errorCode: 'credentials_disabled'`），绝不写入 `audit_logs`；
    - `GET /v1/whoami` 返回 `features` 并将 `key.canResolveCredentials / canRevealCredentials` 收敛为当前生效值（关闭时均为 `false`）。
- [x] **1.5 凭据路由前置门禁与密钥 / 设备授权五端收口**
  - 文件：[routes/credentials.ts](/Users/lm/Documents/code/kioku/apps/server/src/routes/credentials.ts)、[routes/keys.ts](/Users/lm/Documents/code/kioku/apps/server/src/routes/keys.ts)、[routes/device.ts](/Users/lm/Documents/code/kioku/apps/server/src/routes/device.ts)
  - 内容：
    - `routes/credentials.ts` 控制台 5 个端点与 Bearer 3 个端点在路由中间件或各 handler **`try` 块之前**校验 `isCredentialsEnabled`（绝不放进 `CredentialService` 或 `try/catch` 内），停用时抛 `MemoryError(403, ..., CREDENTIALS_DISABLED_CODE)`，走 `stdout` 不污染 `audit_logs`；
    - `POST /v1/console/keys`、`POST /v1/device/grants/approve`、**以及 `POST /v1/device/token` 签发事务内**：停用态强制落 `canResolveCredentials = false, canRevealCredentials = false`，审计 `meta` 记录真实落库值（堵死审批后 60 秒窗口 TOCTOU）；
    - `PATCH /v1/console/keys/{id}`：停用态下省略两字段保留原值，允许置 `false` 主动撤权（级联清 `reveal`），试图将 `false -> true` 提权时返回 `403 credentials_disabled`；
    - `POST /v1/console/keys/{id}/rotate`：明确保留原密钥权限位（仅轮换 secret，停用态由运行态全面拦截，重开无损恢复）；补齐 `routes/keys.ts` 与 `routes/device.ts` 的 OpenAPI `403` 响应声明；
    - 确认 `startService` 中 `prepareMasterKey` 与 `backfillCredentialIndex` 在关闭态照常执行不跳过。
- [x] **1.6 备份与迁移（`transfer`）对称契约**
  - 文件：[routes/transfer.ts](/Users/lm/Documents/code/kioku/apps/server/src/routes/transfer.ts)、[transfer/service.ts](/Users/lm/Documents/code/kioku/apps/server/src/transfer/service.ts)
  - 内容：
    - 停用态下 `export` 与显式传入 `includeCredentials: true` 的 `import/preview`、`import/apply` 统一返回 `403 credentials_disabled`（补齐 OpenAPI `403` 响应，杜绝静默吞参与审计失真）；
    - `includeCredentials: false` 时跳过凭据解密、无需口令、正常预览并仅导入记忆（预览仍返回 `hasEncryptedCredentials: true, credentialsDecrypted: false`）。
- [x] **1.7 服务端单元与集成测试**
  - 内容：覆盖 `system/features.ts` 读写与旧库兼容、`/setup` 传参、`/console/settings/features` 并发锁与扁平审计（同步更新 `audit.int.test.ts` 遍历全部 `AUDIT_ACTIONS`）、MCP 与 `session.start` 动态裁剪及关闭态不写 `audit_logs`、凭据 8 端点 `403 credentials_disabled`、密钥 `create`/`patch`（改名保留、撤权允许、提权 403）/`rotate` 与 `device/token` TOCTOU 边界、停用态主密钥轮换重封休眠凭据、`transfer` 导入导出对称行为。

### 阶段 2 · 管理界面与初始化引导（`kioku`：`apps/web`）

- [x] **2.1 超限/逼近红线 `.vue` 文件前置拆分（严守 `file-size.sh` 棘轮）**
  - 文件：[CredentialsPage.vue](/Users/lm/Documents/code/kioku/apps/web/src/pages/CredentialsPage.vue)（997/1000）、[KeysSettings.vue](/Users/lm/Documents/code/kioku/apps/web/src/components/KeysSettings.vue)（999/1000）、[DataTransferPanel.vue](/Users/lm/Documents/code/kioku/apps/web/src/components/DataTransferPanel.vue)（1217/1217 allowlist）
  - 内容：新建轻量子组件（如 `CredentialsDisabledState.vue`，并从 `KeysSettings.vue`、`DataTransferPanel.vue` 拆出独立子区块）确保不突破单文件 1,000 行 / `<style>` 250 行与既有 allowlist 上限；`QuickCaptureModal.vue`（1791/1791 allowlist）严控零净增行数。
- [x] **2.2 API 客户端、路由与图标登记**
  - 文件：[api/endpoints.ts](/Users/lm/Documents/code/kioku/apps/web/src/api/endpoints.ts)、[routes.ts](/Users/lm/Documents/code/kioku/apps/web/src/routes.ts)、[icons.ts](/Users/lm/Documents/code/kioku/apps/web/src/icons.ts)
  - 内容：
    - 新增 `api.featuresSettings()` / `api.updateFeaturesSettings(body)`；
    - `SETTINGS_SECTIONS` 在 `'keys'` 后新增 `'features'`，补全 `mapSettingsToken` 与页面标题映射；
    - 在 `icons.ts` 登记 `features` 图标（lucide），遵守零运行时外链红线。
- [x] **2.3 初始化页 `/setup` 新增「系统功能」分组**
  - 文件：[SetupPage.vue](/Users/lm/Documents/code/kioku/apps/web/src/pages/SetupPage.vue)
  - 内容：在第 2 步「创建管理员」密码框下方增加带 1px 墨线分隔的「系统功能」分组，首项「托管凭据」默认选「启用」，支持切换「暂不启用」，提交 `POST /v1/setup` 携带 `features: { credentials }`。
- [x] **2.4 新建设置面板「接入 › 系统功能」**
  - 文件：新建 `apps/web/src/components/FeaturesSettings.vue`；修改 [SettingsPage.vue](/Users/lm/Documents/code/kioku/apps/web/src/pages/SettingsPage.vue)
  - 内容：
    - 在 `SettingsPage.vue` 的「接入」分组下紧挨「终端与密钥」挂载「系统功能」（三组 `2 / 4 / 4`），左轨状态微标零请求直接从 `me.data.value?.features.credentials` 计算；
    - `FeaturesSettings.vue` 用纸墨模块行卡与 `SegmentedChoice` 热切换，停用且 `storedCredentialCount > 0` 时展示赭色左竖线休眠保留说明；切停用成功后同步刷新 `ME_KEY`、`features-settings` 并执行 **`queryClient.removeQueries({ queryKey: ['credentials'] })`** 彻底清缓存。
- [x] **2.5 顶栏导航、`⌘K` 搜索与 `/credentials` 完整短路占位**
  - 文件：[ConsoleLayout.vue](/Users/lm/Documents/code/kioku/apps/web/src/layouts/ConsoleLayout.vue)、[useConsoleSearch.ts](/Users/lm/Documents/code/kioku/apps/web/src/composables/useConsoleSearch.ts)、[CredentialsPage.vue](/Users/lm/Documents/code/kioku/apps/web/src/pages/CredentialsPage.vue)
  - 内容：
    - `features.credentials === false` 时隐藏顶栏「凭据」导航项；
    - `useConsoleSearch.ts` 守卫 `credentialsQuery` 与 `matchedCredentials` 均依赖 `credentialsEnabled`，隐藏「新建凭据」与「凭据 · 访问记录」静态项，在 `SETTINGS_SUBPAGES` 的 `keys` 之后加入「设置 · 系统功能」（保持索引 0 为 `keys` 满足 `webCoreI18n.test.ts`）；
    - `/credentials` 停用态完整短路 `credentialsQuery`、`apiKeysQuery`、`logApiKeysQuery`、`?new=1` watch 与 `?view=logs` 面板，零请求渲染 `CredentialsDisabledState` + 跳转 `/settings/features`。
- [x] **2.6 授权页、密钥页、迁移页、明文告警与审计格式化联动**
  - 文件：[AuthorizePage.vue](/Users/lm/Documents/code/kioku/apps/web/src/pages/AuthorizePage.vue)、[IssueKeyModal.vue](/Users/lm/Documents/code/kioku/apps/web/src/components/IssueKeyModal.vue)、[KeysSettings.vue](/Users/lm/Documents/code/kioku/apps/web/src/components/KeysSettings.vue)、[keyFilters.ts](/Users/lm/Documents/code/kioku/apps/web/src/keyFilters.ts)、[DataTransferPanel.vue](/Users/lm/Documents/code/kioku/apps/web/src/components/DataTransferPanel.vue)、[SecretAlertBox.vue](/Users/lm/Documents/code/kioku/apps/web/src/components/SecretAlertBox.vue)、[SuggestionSecretNotice.vue](/Users/lm/Documents/code/kioku/apps/web/src/components/SuggestionSecretNotice.vue)、[QuickCaptureModal.vue](/Users/lm/Documents/code/kioku/apps/web/src/components/QuickCaptureModal.vue)、[audit.ts](/Users/lm/Documents/code/kioku/apps/web/src/audit.ts)
  - 内容：
    - `AuthorizePage` / `IssueKeyModal` / `KeysSettings` / `keyFilters`：停用态隐藏凭据权限开关、凭据计数、行内凭据徽章与 `permission: 'credentials'` 筛选项（切停用自动重置残留筛选），关闭 `credentialsQuery`；`IssueKeyModal` 编辑态停用时不发送 `canResolveCredentials`/`canRevealCredentials`、不触发误脏态；
    - `DataTransferPanel`：停用态直接隐藏「记忆与加密凭据」导出项（不额外拉休眠计数）；导入含加密凭据备份包时隐藏「同时导入加密凭据」与口令框、强制 `importIncludeCreds = false` 直接预览与导入记忆；
    - `SecretAlertBox` / `SuggestionSecretNotice` / `QuickCaptureModal`：保留本地明文警告，停用态隐藏 `:to="newCredentialRoute()"` 跳转按钮；
    - `apps/web/src/audit.ts` 补齐 `settings.features_update` 的标签、图标与扁平 `meta` 摘要格式化（同步更新 `audit.test.ts`）。
- [x] **2.7 前端三语词典与规范门禁**
  - 文件：`apps/web/src/i18n/messages/{en,zh-CN,zh-TW}/**`
  - 内容：补齐三语新增键，严守 `copyRules.test.ts` 禁词（禁用「词条」「宿主」「槽位」「你」「Key」「Secret」「boot」，统一用「记忆」），通过 `i18n.test.ts`、`copyRules.test.ts`、`securityGuards.test.ts`、`tokens.test.ts`。
- [x] **2.8 前端单元测试**
  - 内容：更新 `routes.test.ts`（9 → 10 项）、`audit.test.ts`、`useConsoleSearch`、`/credentials` 停用短路、`IssueKeyModal` 编辑态不误清权与脏态、`/setup` 传 `features` 及 `FeaturesSettings` 热切与清缓存单测（严禁新增 `?raw` 源码正则测试）。

### 阶段 3 · Kioku 全量门禁与预览走查

- [x] **3.1 运行完整门禁**
  - 命令：`scripts/check.sh`（覆盖 lint、format、typecheck、file-size、comments、单测、集成测试与全量构建）。
- [x] **3.2 启动真实服务与前端走查**
  - 内容：在隔离测试库启动后端与构建后的前端（`0.0.0.0`），实际走查 `/setup` 系统功能分组、`/settings/features` 热切联动顶栏与 `⌘K` 清缓存、`/credentials` 停用占位、`/authorize`、`/settings/keys`（编辑老密钥不误清权）、`/settings/transfer`（导入加密备份包免口令仅导记忆）、以及浅色/深色主题与窄屏响应式表现。
- [x] **3.3 修复走查发现的问题并复跑门禁**
  - 确认无遗留回归。

### 阶段 4 · `kioku-plugins` CLI 与插件缓存自愈适配（独立分支）

- [x] **4.1 建立 `kioku-plugins` 功能分支并扩展 `WhoamiResponse` 解析**
  - 分支：`feat/credentials-feature-toggle`
  - 文件：[types.ts](/Users/lm/Documents/code/kioku-plugins/packages/cli/src/types.ts)、[api.ts](/Users/lm/Documents/code/kioku-plugins/packages/cli/src/api.ts)
  - 内容：解析可选 `features?: { credentials: boolean }`（旧版服务端无该字段视为启用）；不改动公开 `GET /v1/health`。
- [x] **4.2 TUI 与 CLI 4 处状态展示精进**
  - 文件：[tui.ts](/Users/lm/Documents/code/kioku-plugins/packages/cli/src/ui/tui.ts)、[status.ts](/Users/lm/Documents/code/kioku-plugins/packages/cli/src/commands/status.ts)、[doctor.ts](/Users/lm/Documents/code/kioku-plugins/packages/cli/src/doctor.ts)、[installer.ts](/Users/lm/Documents/code/kioku-plugins/packages/cli/src/installer.ts) 与三语词典
  - 内容：
    - TUI 顶栏与左侧状态徽标不增噪音（不触发 `! 需关注`）；右侧详情 `凭据权限` 行极简 4 档（零括号注释）：`实例已停用`（灰）/ `禁止`（灰）/ `仅注入` / `注入与读取明文`（警示色）；
    - `kioku status` 主服务端段从同服已连客户端 `who.features` 派生灰色 `托管凭据：已停用`（无同服客户端时不显示），客户端行省略 `· 禁止凭据`（`otherServer` 独立停用时行内轻标 `凭据已停用`）；`--json` 原样透出 `who.features`；
    - `kioku doctor` 中性输出 `凭据权限：实例已停用`（不报 warn），`DoctorTargetReport` 显式增加 `features` 字段供 `--json` 输出；
    - `formatHandshakeLines` 显示 `凭据已停用`。
- [x] **4.3 `kioku cred` 交互早失败与 `403 credentials_disabled` 测试覆盖**
  - 文件：[cred.ts](/Users/lm/Documents/code/kioku-plugins/packages/cli/src/commands/cred.ts) 及对应单测
  - 内容：`kioku cred set` 在交互向导分支与 `-f <field>` 交互输密分支进入填表前先静默探一次 `GET /v1/whoami`，一次拦截实例停用、无凭据权、只读密钥、仅通用密钥四类必败条件（零列表载荷、非交互/管道仍直发 `PUT`）；锁定 `cred ls`/`set` 对 `403 credentials_disabled` 透传提示不误判 `404`；保持 `packages/core` 与 9 份 `lib/` 副本零改动。
- [x] **4.4 `openclaw` 与 `omp` 工具清单缓存自愈优化**
  - 文件：[plugins/openclaw/kioku.js](/Users/lm/Documents/code/kioku-plugins/plugins/openclaw/kioku.js)、[plugins/omp/index.js](/Users/lm/Documents/code/kioku-plugins/plugins/omp/index.js) 及对应单测
  - 内容：
    - **被拒自愈（两插件共用）**：同时检测 `callTool` 正常返回的 `{ isError: true, text }` 与 `catch (err)` 异常文本中的 `Tool kioku_* not found/disabled`，命中后在 `30s` 冷却防抖内失效内存 `toolsAt` / `refreshedAt` 并异步重拉 `listTools`（`omp` 尊重 `nextRetryAt` 并同步更新 `activeToolsByName` 与 `pruneActiveTools(ctx)`）；
    - **冷启动静默刷新**：`omp` 源码已具备冷启动刷新无需重复改造；`openclaw` 改为冷启动先 0ms 同步读缓存注册同时后台静默刷一次 `listTools`，并同步更新 `plugins/openclaw/__tests__/kioku.test.mjs:456` 既有断言与注释。
- [x] **4.5 运行 `kioku-plugins` 门禁与双仓联调**
  - 命令：`scripts/check.sh`，并对接阶段 3 的 Kioku 本地实例实测 TUI、`kioku status`、`kioku doctor`、`kioku cred`、`kioku run` 与 `openclaw`/`omp` 刷新自愈行为。

### 阶段 5 · 文档同步、代码审查与收尾归档

- [x] **5.1 同步项目文档**
  - 文件：[docs/design.md](/Users/lm/Documents/code/kioku/docs/design.md)、[AGENTS.md](/Users/lm/Documents/code/kioku/AGENTS.md)（`settings.features` 键、设置 3 组 10 项、20 个高危审计动作、`whoami` 字段与关闭态行为）及必要的 README / 插件说明。
- [x] **5.2 `kioku` 开 PR、CI 绿灯后执行代码审查并修复问题**
  - PR：[lonelyman0108/kioku#322](https://github.com/lonelyman0108/kioku/pull/322)（`scripts/pr.sh --no-merge`）；CI 全绿后完成独立代码审查并修复退出登录态查询短路、`FeaturesSettings` `cancelQueries`、`import/apply` 事务内复核与 5 处停用态残留文案。
- [x] **5.3 `kioku-plugins` 开 PR、CI 绿灯后执行代码审查并修复问题**
  - PR：[lonelyman0108/kioku-plugins#76](https://github.com/lonelyman0108/kioku-plugins/pull/76)（`scripts/pr.sh --no-merge`）；CI 全绿（含 Windows 与 10 路 E2E）后完成独立代码审查并修复 `omp` 切语失败保活、`openclaw` 退避窗与旧闭包短路、`status` 半失败回退。
- [ ] **5.4 合并后归档本计划文档**
  - 在本文件顶部补充归档说明，`git mv` 移至 `docs/archive/plans/2026-12-14-system-features-credentials-toggle.md` 并在 [docs/archive/README.md](../archive/README.md) 登记索引。

## 验证记录

| 日期 | 项 | 命令或方法 | 结果 |
|---|---|---|---|
| 2026-12-14 | 交互 Demo 确认 | T3 Code `html_preview` / `html_render`（Web 方案 B + TUI/CLI 仿真） | 通过 |
| 2026-12-14 | 阶段 1 契约与服务端验证 | `pnpm --filter @kioku/contracts test` + `@kioku/server` typecheck + `KIOKU_TEST_DATABASE_URL=... vitest run`（8 组集成测试 + `features.int.test.ts`） | 全部通过 |
| 2026-12-14 | 阶段 2 前端验证 | `pnpm --filter @kioku/web build` + `typecheck` + `test`（53 文件 / 371 用例含 `copyRules` / `i18n` / `securityGuards` / `tokens`）+ `file-size.sh` | 全部通过 |
| 2026-12-14 | 阶段 3 完整门禁与构建冒烟 | `KIOKU_TEST_DATABASE_URL=... scripts/check.sh` + 真实构建产物 `apps/server/dist/index.mjs` + `apps/web/dist` 冒烟（`/v1/health` 零泄露、`/v1/setup` 停用、`403 credentials_disabled`、热切恢复） | 全部通过 |
| 2026-12-14 | 阶段 4 插件门禁与双仓联调 | `kioku-plugins` `scripts/check.sh`（CLI 33 文件 471 用例、`openclaw` 29、`omp` 28、全部插件与 `hermes` pytest 43/43）+ 构建产物双仓端到端联调（`status`/`doctor`/`cred`/`run` 停用与热切恢复） | 全部通过 |
| 2026-12-14 | 阶段 5 独立代码审查与修复复验 | 独立审查 `kioku#322` 与 `kioku-plugins#76`（0 个 P0，修复 3 个 P1 与 4 个 P2），双仓全量 `scripts/check.sh` 复跑并推送复验 CI | 全部通过 |

## 阻塞项

| 阻塞 | 影响哪些任务 | 等谁、等什么 | 记录日期 |
|---|---|---|---|
| 无 | — | — | — |

## 变更记录

| 日期 | 变更 |
|---|---|
| 2026-12-14 | 建立全生命周期计划文档，锁定方案 B（设置「接入 › 系统功能」2/4/4）与 `/setup`「系统功能」分组设计 |
| 2026-12-14 | 精进阶段 4：明确 TUI/CLI 4 档极简文案、交互式 `kioku cred set` 早失败、`openclaw`/`omp` 工具缓存刷新与被拒自愈 |
| 2026-12-14 | 独立评审后修订全计划：修正审计扁平 `meta` 与并发锁、堵死 `device/token` TOCTOU 与 `PATCH` 误清权、收口 `mcp`/`credentials` 拦截防污染审计、规划 4 个逼近棘轮上限的 `.vue` 前置拆分、补齐 `useConsoleSearch` 缓存清理与 3 处明文告警跳转、修正 `transfer` 停用导入契约、`cred set` 改探 `whoami`、`openclaw`/`omp` 修正 `{ isError: true }` 自愈路径并删减 3 项冗余设计 |
