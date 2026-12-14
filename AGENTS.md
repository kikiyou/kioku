# Kioku

面向单人自托管 Coding Agent 与个人助理的长期记忆与托管凭据服务。TypeScript monorepo：后端 Node 22 + Hono + Drizzle + PostgreSQL（pgvector、zhparser）+ pg-boss，管理界面 Vue 3 + Nuxt UI 4（纯 Vue SPA，由后端托管）。

提交、PR、发版的完整规范见 [CONTRIBUTING.md](CONTRIBUTING.md)；设计见 [docs/design.md](docs/design.md)。本文件只写 agent 需要、又无法从代码推出来的内容，每条约定都附原因。超过 300 行时拆到子目录的 AGENTS.md。

## 工作方式

- 只在分支或 worktree 上工作，分支名 `<type>/<slug>`；用 `scripts/pr.sh` 开 PR，**不直接提交或推送 main**。原因：main 受保护，PR 是唯一经过门禁的入口。
- 提交与 PR 标题：`<emoji> <type>(<scope>): <中文主题>`，首行 ≤ 72 字符；类型表见 CONTRIBUTING.md「提交规范」。钩子会拦下不合规的提交。
- **不加任何署名 trailer**（包括 agent 自身署名、`Signed-off-by` 等）。原因：规范禁止 AI/工具署名与评审 trailer，钩子与 CI 两道都拦（钩子仅放行标准格式的人类协作 `Co-authored-by`）。
- 注释只讲代码本身，不写需求号、阶段号、验收号这类流程编号；这些编号只留在 `docs/` 的过程文档。`scripts/lint/comments.sh` 会检查。
- 单文件与组件样式行数遵循只减不增棘轮（`scripts/lint/file-size.sh`，不限制全仓总行数）：新建生产代码单文件不超过 1,000 行、`.vue` `<style>` 总计不超过 250 行；既有超限文件在 `scripts/lint/file-size.allowlist` 中只允许收紧（`--tighten`）或移除，禁止净增。新增前端业务单测不再使用 `?raw` 源码正则绑死 `.vue` 结构（`?raw` 仅留给规范门禁测试）。
- 提交前跑 `scripts/check.sh`（纯文档改动可用 `--quick`），结果写进 PR 的「验证」节。
- PR 的 CI 通过后先做代码审查（`/code-review`），确认的问题修掉、CI 重新通过后才合并。原因：维护者要求，CI 只保证测试通过，不保证设计和安全没有问题。
- 一次性的进度写进 `docs/plans/` 的计划文档，不写进本文件。
- 模块结构由维护者先建好，agent 在已有结构内实现；需要新增顶层包或目录时先在 PR 里说明。原因：维护者习惯自己定模块边界。
- 许可证 Apache-2.0。从 Lore 或其他第三方项目复制、改写代码时，在 `NOTICE` 里登记来源与原许可证。原因：MIT 与 Apache-2.0 都要求保留原版权声明。
- 仓库里不写任何私有部署信息（内网地址、自建服务域名、账号、邮箱）。原因：仓库公开。示例一律用 `example.com`、`127.0.0.1`。

## 禁区

原因：这些操作影响发布、平台或门禁本身，必须由维护者本人执行或发起。

- 不发起维护者没要求的发版。维护者发起并确认版本号后，可按 CONTRIBUTING.md「发布」一节提交发布 PR、运行发布脚本、推送版本 tag；不删除、不移动 tag。
- 未获维护者当次明确确认前，不上传、不部署（tag 推送后由 `release.yml` 自动完成的构建与推送除外）。
- 不改 GitHub 平台设置（secrets、规则集、仓库可见性），不读取或打印密钥文件（`~/.config/*/token`、`.env`、钥匙串）。
- 不用 `--no-verify`、`push --force`。
- 改 `.githooks/`、`.github/workflows/`、`scripts/check.sh`、`scripts/ci/`、发布脚本时，只开 PR（`scripts/pr.sh --no-merge`），由维护者审阅后合并。
- 无人值守任务一律 `scripts/pr.sh --no-merge`。

## 命令

- 门禁：`scripts/check.sh`（`--quick` 跑通用检查与 Node `typecheck` / `lint` / `format:check`）
- 初始化：`scripts/bootstrap.sh`
- 开 PR：`scripts/pr.sh`（`--no-merge` 只开不合并）
- 本地运行：`pnpm dev`（后端 18920，管理界面 5173）
- 单项检查：`pnpm typecheck`、`pnpm lint`、`pnpm format:check`、`pnpm test`、`pnpm build`

## 目录与约定

| 路径 | 内容 |
|---|---|
| `scripts/check.sh` | 唯一门禁入口，本地与 CI 行为一致 |
| `scripts/ci/` | 只被 CI 调用的小脚本 |
| `docs/design.md` | 总体设计：15 张扁平表、在场引擎、托管凭据、模型库与用量、结构化日志与安全审计、接入协议、界面用语与三语规范 |
| `docs/deploy.md` | 部署、配置项、备份升级与主密钥轮换（默认英文） |
| `docs/setup.md` | 仓库与 GitHub 平台、Runner、镜像仓与测试库初始化（默认英文） |
| `docs/doc-maintenance.md` | 文档归属、命名模式、防漂移核查与归档规范 |
| `docs/plans/` | 活跃计划文档，命名 `YYYY-MM-DD-<slug>.md`（模板见 `template.md`），完成后归档到 `docs/archive/plans/` |
| `docs/archive/` | 已完成或已取代的历史文档（`README.md` 索引，不作现行事实源） |
| `docs/adr/` | 长期决策记录（`NNNN-<slug>.md`） |
| `apps/server` | 后端。`app.ts` 组装路由，`index.ts` 只负责监听端口；路由按资源放 `routes/`，运维命令入口在 `cli/ctl.ts`（仅含 `status`，支持 `--lang` / `--json`） |
| `apps/web` | 管理界面。页面放 `pages/`，外壳在 `layouts/ConsoleLayout.vue`，基础 UI 原语放 `components/ui/`；后端调用集中在 `api/endpoints.ts`（响应按 contracts schema 校验）；服务端状态用 TanStack Query，全局一个 `queryClient`（`query.ts`）；图标登记在 `icons.ts` |
| `packages/contracts` | 只放 zod schema 与纯工具函数，不放服务端/前端实现；后端路由和前端解析都从这里取 |

- workspace 包以 TS 源码互相引用（`exports` 指向 `src/`），后端用 tsdown 打包时一并打进产物。原因：省掉各包单独构建的步骤。
- 依赖版本写死、不加 `^`。pnpm 默认拒绝发布不足一天的新版本，遇到时换前一个版本，不要加 `minimumReleaseAgeExclude`。原因：给被投毒的包留出被发现的时间。
- 本仓不含 `sdks/python`、测试台、Bitwarden 密码库接入、AstrBot 群聊机器人或对象存储定时备份；数据导入导出（含可选口令加密凭据与外部 Lore 两步导入）集中在 `apps/server/src/transfer/`、`routes/transfer.ts` 与 `apps/web/src/components/DataTransferPanel.vue`。插件与命令行工具维护在 [kioku-plugins](https://github.com/lonelyman0108/kioku-plugins)：改生命周期输出格式（`POST /v1/lifecycle/event`）、浏览器授权（`/v1/device/*`）、`GET /v1/whoami` 或 `kioku run` 依赖的凭据取值接口（`POST /v1/credentials/resolve`，含 `field` 与 `expired` 字段）时，必须保持与插件仓库兼容或同步修改。
- 管理界面的 `typecheck` 先跑一次 `vite build`：Nuxt UI 的 Vite 插件在构建时才生成 `auto-imports.d.ts`、`components.d.ts`，没有它们 vue-tsc 会报找不到组件。

## 管理界面的设计与文案

改界面时遵守这一节；术语对照与禁用规则见 `docs/design.md`「界面用语」。

- 样式变量只在两处：`apps/web/src/assets/css/main.css`（纸墨色板、`brick`/`ochre`/`moss`/`lake` 语义色阶、系统字体栈，浅色深色各一套，映射到 Nuxt UI 变量）和 `apps/web/src/theme.ts`（组件 slot 的全局覆盖）。页面与组件里不写颜色值和字体名。不再存在旧版 6×4 地层色带与敏感级纹理，`tokens.test.ts` 会核对对比度、零圆角、零阴影，并断言已移除 `--layer-*`、`--access-*`、`--strata-*`。
- 砖红（Nuxt UI 的 `error`）是唯一的强调色，只给告警、角标计数和破坏性操作。零圆角，层次全靠 1px 墨线（`--ui-rule`）与次级细线，不用阴影（`main.css` 将 `--ui-radius` 设为 `0rem` 并清空 `--shadow-*`）。
- 只用系统字体栈，不打包字体、不向第三方请求字体；logo（`KiokuMark.vue` 与 `public/` 下图标）只取 Shippori Mincho 字形轮廓写成路径，来源与许可证登记在 `NOTICE`。正文不小于 14px，标签不小于 12px；短 ID `m-xxxxxx`、凭据标识、访问密钥前缀与代码用等宽字；数字用正文字体加 `tabular-nums`。
- 图标只用 lucide 一套，全部登记在 `apps/web/src/icons.ts`（构建时打包，避免运行时请求公共 Iconify）；导航、设置标签、操作按钮的图标旁一定配文字，不只留图标（输入框内附属微控件如清除 `×` 与密码显隐切换除外，须提供完整 `aria-label` 与 `title`）。
- 3+1 主导航（`layouts/ConsoleLayout.vue` 与 `routes.ts`）：`记忆`（`/memories`，左侧列表筛选 + 右侧 Markdown 编辑器、版本历史抽屉与双链面板）、`整理`（`/organize`，兼容 `/inbox` 重定向；集中发起结构检查与三模式整理并确认待确认建议）、`凭据`（`/credentials`，加密托管凭据管理，左轨支持「全部凭据 / 访问记录」切换以集中查看全部凭据日志与已删除凭据记录，单条详情顶栏支持抽屉查看单条记录；当 `features.credentials = false` 时隐藏顶栏与 `⌘K` 凭据入口并在 `/credentials` 零请求展示停用占位）、`设置`（`/settings/:tab?`，三组十项：接入「`keys` 终端与密钥 / `features` 系统功能」、模型与整理「`models` 模型库 / `routing` 功能选用 / `schedule` 定时计划 / `usage` 调用与用量」、账号与数据「`account` 账号与登录设备 / `audit` 安全与变更记录（排除凭据的系统级只读变更记录） / `transfer` 备份与迁移 / `about` 关于」）。通用原语集中在 `apps/web/src/components/ui/`（`DiffViewer`、`EmptyState`、`EntryFrame`、`ListFilterBar`、`NoteLine`、`PasswordInput`、`PropertyList`、`ReadFailureNote`、`SaveBar`、`SectionHeading`、`TopicTagList`、`WikiText`）。
- 正文编辑接入 `apps/web/src/secretHint.ts`（`findSecretMatches`；`detectSecretPrefixes` 用于 `transfer/service.ts` 导入预览），在浏览器本地做轻量常见明文前缀提醒，只提示、不阻断保存。
- 一次性访问密钥明文弹窗（`IssueKeyModal.vue`、`KeysSettings.vue` 轮换弹窗）展示期间设 `dismissible: false`、`close: false`，只能点确认关闭；凭据明文查看（`CredentialsPage.vue`）只放组件局部 `ref`，关闭立即清空，绝不进入 TanStack Query 缓存。
- 跳过登录检查的页面只有 `/setup`、`/database-unavailable`、`/login` 与 `/unavailable`；`/authorize` 须登录后访问，确认码只从输入框经请求体提交、不进 URL 查询参数，批准按钮不放在 `<form>` 内（防误回车签发）；`/onboarding` 亦须登录后访问，仅在 `MeResponse.modelOnboardingPending` 为真时由路由守卫从工作台默认落点导向（白名单放行 `/authorize`、`/settings/*` 与异常/登录页），保存任意模型渠道或跳过后单向收敛为假。退出当前设备一律走 `useLogout`（统一处理未保存确认与清缓存）；不可逆确认用 `ConsequenceModal`（不用 `<form>`）。
- 文案不把代码逻辑翻成大白话，不讲权限逻辑（不写「读得到」「读不到」），不用第二人称（「你」），量词用「个」「条」（访问密钥用「个」不用「把」）；禁用词与产品用语由 `apps/web/src/__tests__/copyRules.test.ts` 扫描全部 `.vue`、`.ts` 与三语词典核对，新增规则同步更新该测试与 `docs/design.md`「界面用语」。
- 全局三语国际化（`en` 默认 / `zh-CN` / `zh-TW`）：共享归一化与 `Accept-Language` 解析在 `packages/contracts/src/i18n.ts`；服务端词典与实例默认语言（`settings` 键 `locale`，兜底 `KIOKU_LOCALE` / `KIOKU_LANG`，`kioku-ctl` 支持 `--lang`）在 `apps/server/src/i18n/`；管理界面词典与 `useI18n`（`localStorage` 键 `kioku.locale`，同步 `@nuxt/ui/locale` 与 `Accept-Language`）在 `apps/web/src/i18n/`。三语键完整度与占位符一致由 `i18n.test.ts` 核对，核心三语禁用词与英文漏译由 `copyRules.test.ts` 门禁，不可妥协的前端安全与图标注册红线由 `securityGuards.test.ts` 门禁。

## 已知的坑

- typescript-eslint 8 只支持 TypeScript 6.0 以下，所以 TypeScript 固定在 6.0，不升到 7。
- tsdown 产物是 `dist/index.mjs` 和 `dist/ctl.mjs`（不是 `.js`）。版本、提交与构建时间在打包时经 `tsdown --config-loader tsx` 写进产物（`tsdown.config.ts` 与 `src/buildInfo.ts`），镜像取构建参数 `KIOKU_VERSION`、`KIOKU_COMMIT`、`KIOKU_BUILD_TIME`，本地取 git，运行时不读这几个环境变量。
- 管理界面 tsconfig 关闭了 `exactOptionalPropertyTypes`（Nuxt UI props 类型不兼容），服务端保持开启；`useToast` 等组合式函数显式从 `@nuxt/ui/composables` 导入。页面与组件的 scoped 样式不在 CSS layer 里、会压过 Tailwind 工具类：不要用与工具类同名的类名，窄屏显隐写在 scoped 媒体查询里，flex 容器内 SVG 图标显式设 `display: inline-block`。
- **扁平 15 表，无行级安全（RLS）**：核心表为 `accounts`、`sessions`、`settings`、`api_keys`、`device_grants`、`entries`、`entry_embeddings`、`entry_links`、`entry_events`、`credentials`、`turn_buffer`、`dream_suggestions`、`model_call_logs`、`model_usage_daily`、`audit_logs`。单人自托管不启用 RLS，数据库普通角色与超级用户均可接入（`db/probe.ts` 核对连接串格式、连通性、`vector`/`zhparser` 扩展、建表/建模式写权限与迁移基线）。当前基线迁移为 `0000_baseline`（`migrations/meta/_journal.json` 中 `when = 1796000000000`，高于旧版时间戳以便 `db/migrate.ts` 拦截旧库并报 `pre_baseline`）；迁移文件合并后不可修改。
- **权限边界必须 JS 与 SQL 同步**（`access/scope.ts`）：`canReadEntry` / `readableEntrySql` 与 `canAccessCredential` / `credentialRealmConditionSql` 改一边必须改另一边（`scope.int.test.ts` 逐条交叉校验）。`api_keys.allowed_realms` 是硬边界：对词条读取而言，`null` 放行全部，非 `null` 放行无场域通用词条或有交集词条；对词条写入而言，非空 `allowed_realms` 密钥缺省建词条自动继承 `resolveAllowedRealmsWithFocus(allowedRealms, focusRealms)` 且禁止写穿或清空为全局 `realms = []`，`allowed_realms = []` 仅通用密钥始终落 `[]`；对凭据而言**失败即拒绝（fail-closed）**——必须 `can_resolve_credentials = true`，且当密钥限定 `allowed_realms` 时，未限定场域的凭据（`credentials.allowed_realms` 为 `null` 或空）一律拒绝，必须与密钥场域有非空交集；`can_reveal_credentials`（默认 `false`）受 Contracts `superRefine`、DB `CHECK` 与 `PATCH` 级联清零三层约束禁止 `reveal = true && resolve = false`，MCP 凭据工具集由 `credentialToolset(key, { credentialsEnabled })` 统一驱动。
- **在场引擎**（`recall/boot.ts`、`recall/recall.ts`）：`boot` 编译 `kind = 'entry' AND boot_mode <> 'none'`（`boot_mode: 'none' | 'index' | 'full'`，数据库约束与 `is_pinned` 强同步）且通过 `matchesBootScene` 去冲突的词条，默认 7,000 字全文展开预算按「项目/客户端 > 环境/场域 > 全局（≤ 50%）」分层输出并附优先级声明 + 3,000 字独立目录槽（`index` 永不抢占全文预算），`synthesizeFocus` 在 `allowed_realms` 非空时对请求覆盖取交集、`focus_realms` 仅作启动聚焦不放宽安全边界，并附同 `(device_key, project_slug)` 最近 3 条 `episode` 摘要（单行参考，非指令）。`recall` 仅检索 `kind = 'entry'`，融合 1024 维 pgvector HNSW（`hnsw.ef_search = 200`、`hnsw.iterative_scan = relaxed_order`；`buildEmbeddingText` 不拼 `topics`、超 8,000 字附 `##` 纲要）与 `kioku_zh` BM25（尚无当前模型向量行的新词条或嵌入超时时按纯全文计分，不做 0.35 折损），基础分达到 `RELEVANCE_FLOOR`（0.15）后叠加场景亲和分（`computeSceneDelta`），再对过阈值种子做 1 跳双向 `entry_links` 扩散（`LINK_DECAY = 0.55`，受 `readableEntrySql` 与 `hasExclusiveSceneConflict` 过滤）。
- **扁平词条与双链**：短 ID `m-xxxxxx`（无歧义 Base30 6–8 位）全实例全局唯一（含软删除行）；`extractWikiLinks` 与 `redirectWikiLinksInContent` 均跳过围栏代码块与 CommonMark 行内代码；写入时同步计算 `entries.search_tags`，确保生成的 `fts` 列只调用不可变函数；词条正文全部明文存储、不含机密加密列，与独立凭据模块完全解耦（不再使用 `{{cred:...}}` 占位符）。
- **托管凭据、系统功能开关、MCP 三工具与启动同步主密钥轮换**（`system/features.ts`、`credential/`、`crypto/rotation.ts`、`mcp/credentialTools.ts`）：系统功能开关以零 DDL 键 `settings.features`（`{ credentials: boolean }`，缺省 `{ credentials: true }`）持久化，支持在 `/setup`「系统功能」分组与 `GET|PUT /v1/console/settings/features`（事务咨询锁 + 扁平审计 `settings.features_update`）热切；停用时保留 `credentials` 休眠数据且不跳过 `prepareMasterKey` 与轮换重封，8 个凭据端点与 `includeCredentials: true` 的 `transfer` 端点在 handler `try` 块前统一返回 `403 credentials_disabled`（不污染 `audit_logs`、绝不回 404），`POST /console/keys` / `device/grants/approve` / `device/token` 事务内收敛凭据权限为 `false`，`PATCH /console/keys/{id}` 省略两字段保原值、允许撤权、拒绝 `false -> true` 提权（`403`），`rotate` 保留原权限位，`GET /v1/health` 不暴露 `features`，仅 Bearer `GET /v1/whoami` 返回可选 `features` 与生效权限。统一键值对凭据模型，支持可选 `tags`（最多 16 个 `SceneSlug`）、最多 32 个命名字段及明文派生索引列 `uris`/`username`（`deriveCredentialIndex` 严禁从 `secret !== false` 字段派生，覆盖新建/更新/CLI `upsert`/导入 4 写路径；`startService` 在 `prepareMasterKey` 后运行非致命 `backfillCredentialIndex()`，绝不阻断启动，`checkMasterKey` 不写库）；AES-256-GCM 信封加密覆盖 `credentials`（`aad = credential:<id>`）与 `settings` 中 `model_providers` 的供应方 API Key（`aad = settings:provider:<providerId>`，兼容旧 `settings:embedding`/`settings:chat_llm` 迁移）。`POST /v1/credentials/resolve` 供 `kioku run` 一次性原子取值（`Cache-Control: no-store`，响应保持 `{ values, expired: [] }`）：显式指定 `field` 时查 `payload.fields[field]` 与兼容旧命名 `<slug>-<field>`，**缺失严格返回 404，绝不回退主值 `value`**；仅在全部 `refs` 校验并解密完成后直接更新命中凭据的 `credentials.last_used_at`（管理界面 `reveal` 不更新该列）。MCP 提供 `kioku_list_credentials`（3 档 URL / 4 档关键词排序）、`kioku_save_credential`（409 非密冲突摘要与毫秒乐观锁）与 `kioku_reveal_credential`（复用 `resolveForKey` 严禁调用控制台 `reveal()`、10 分钟 20 次限频、明文仅放 `text` 无 `structuredContent`、不标 `readOnlyHint`、落 `credential.reveal` 审计）；`save`/`upsert`/`resolve`/`reveal` 将机密值登记至全局有界短 TTL LRU（`secretScrubber.ts`，15m、≥ 8 字符），并于原文并行收集 LRU 与 `@kioku/contracts` `findSecretMatches`（含未闭合 PEM 主体清理）区间合并替换，保护两条静默自动链路：`extraction/buffer.ts` 计算原文 `turnHash` 后、`extraction/extract.ts` / `prompt.ts`（字段截断前脱敏）与 `rollingEpisode.ts`（合并历史锚点 `disclosure` 前脱敏）经 `scrubAutoCaptureText` 闭环落盘、信号嵌入与 `detectDirectiveConflicts` 出站，`recall/recall.ts` 的 `embedQuery` 经 `prepareEmbeddingQuery` 在 32 KB 窗口内先剥离为空格再截断（清洗后无有效语义静默回退纯 BM25 不告警），手动写记忆仍维持仅提示不阻断。`startService` 启动时同步执行 `prepareMasterKey`：校验全部密文，配置了 `KIOKU_MASTER_KEY_PREVIOUS` 时同步完成重封（无后台轮换队列），无法解密时抛 `MasterKeyError` 并由 `runtime.ts` 进入只读诊断态 `failed`（在初始化页接入已有库时返回 422 且不落盘 `kioku.json`）。
- **后台任务与自动整理**（`jobs/queue.ts`、`extraction/`、`models/client.ts`、`models/store.ts`、`models/telemetry.ts`）：共 6 个 pg-boss 队列（`embed-entry`、`embed-backfill`、`extract-episode`、`dream`、`dream-cron`、`cleanup-expired`）。模型配置解耦为 `model_providers`（多供应方模型库）+ `model_bindings`（`embedding`/`organize`/`fast` 三功能选用，`fast` 支持继承 `organize` 或独立选用，`organize`/`fast` 各自配置思考等级 `reasoningEffort`，`default` 不注入字段），调用明细由 `ModelCallRecorder` 异步批量写入 `model_call_logs` 并预聚合至 `model_usage_daily`（查询时按当前单价实时估算费用），首次启用对话模型且定时整理未被手工配置时自动开启 `standard`（24h），并由 `ModelClientError` 执行分层重试。`dream-cron`（每小时 41 分）探测到期模式并投递至 `dream` 串行队列（上限 5，支持取消、移除/清空等待队列与历史失败项重试，上游致命故障时熔断中止剩余队列）；`cleanup-expired`（每小时 17 分）清理过期会话与设备授权、闲置超 24 小时 `turn_buffer`、回收站超 30 天词条、过期超 30 天 `episode` 物理清理及关联 pending 建议删除、已处理超 30 天建议、`tidy_checked_versions` / `dream_failed_cooldown` 失效键裁剪，以及按保留期清理 `model_call_logs`、超 365 天的 `model_usage_daily` 与超 90 天的 `audit_logs`。`turn.end` 按 `(device_key, project_slug, session_id)` 缓冲至 `turn_buffer`（跳过 `cron`/`subagent` 与只读密钥，单会话桶最多 100 轮、同设备项目总帽 500 轮，并带 `turn_hash` 幂等去重），满 10 轮立即触发或空闲 10 分钟按 `sessionId` 分段单次三槽抽取 `{ title, summary, facts, directives }`，以 `resolveAllowedRealmsWithFocus` 归因场域并将信号零 DDL 存于 `episode.disclosure`（仅含信号活跃 `episode` 做信号定向嵌入，绝不进日常 `recall`，过期/转正/清空自动回收）；`dream` 支持 `standard` / `tidy`（附库内高频主题收敛 `topics` 与 `disclosure`） / `cross_memory`（四阶段漏斗跨记忆整理，含互斥环境/项目合并守卫、同场域跨 ≥ 2 次独立会话重复偏好拾遗及带事实向量的摘要对账），共生成 7 类待确认建议（`distill_episode` 支持显式 `[]` 放宽项目/环境与建议 `proposed_boot_mode`，`realms` 严守 fail-closed）写入 `dream_suggestions`，经 `EntryService.applySuggestion`（或批量 `batch-apply`）校验版本号与防线后应用（合并重复同时在事务内自动重定向全库反链）；编辑页另提供不占全局 `dream` 锁的 SSE 单条规范与单条查重关联端点。`pgBossSsl` 将 `sslmode=require` 换算为 `{ rejectUnauthorized: false }`，避免 node-postgres 把它当 verify-full。
- **结构化运行日志与轻量安全审计**（`http/logger.ts`、`http/redact.ts`、`audit/`、`routes/audit.ts`）：通过 `KIOKU_LOG_LEVEL`（`debug | info | warn | error | silent`，默认 `info`）输出零依赖 NDJSON 访问日志，高频只读（`boot`/`recall`/`lifecycle`/MCP 只读/轮询）、未认证 401/429 与非凭据 403 **仅走 `stdout`**（含 MCP HTTP 200 隐身报错穿透与常开 `kind: "audit"` 通道，绝不落库防写放大与 DB DoS）；仅 20 个高危凭据、认证、密钥、设备授权、迁移、永久删除与模型/系统功能配置动作同步写入无外键级联的 `audit_logs`（业务写操作走 `recordInTx` 随事务提交后输出 `stdout`，只读敏感读取与凭据/改密拒绝走 `recordFailOpen` 并受 `CredentialDeniedLimiter` 同主体每分钟 10 行限频，白名单 `meta` 清洗且 ≤ 2 KB，保留 90 天自动清理，绝不进入 `transfer` 导出包）；控制台通过 `GET /v1/console/audit-logs`（`Cache-Control: no-store`）只读分页查询。
- **数据库状态与初始化**（`runtime.ts`、`service.ts`、`db/probe.ts`、`dataDir.ts`、`models/onboarding.ts`）：`missing`、`unavailable`、`failed`、`ready` 统一经 `startService` 启动。瞬时连接故障进入 `unavailable` 并退避重试（5 秒起至 60 秒，`/v1/health` 回 503、不开初始化码）；连接串格式无效、缺扩展、缺少写权限、旧架构库结构、未知新迁移、主密钥不匹配进入只读诊断态 `failed`（`/v1/health` 回 503、不自动退避、不开初始化码，前端展示结构化检查表并支持 `POST /v1/setup/database/retry` 重新检查热恢复）；运行中遇到瞬时数据库断线在 `app.onError` 返回 503。连接读取顺序为 `DATABASE_URL` 优先、其次 `KIOKU_DATA_DIR/kioku.json`；`postgresOptions` 不发额外启动参数（兼容 PgBouncer），探测在只读事务内 `set local statement_timeout`。初始化码有 130 位熵、按客户端限流、不另要同源请求头（支持脚本化初始化）。`POST /v1/setup` 创建首个管理员账号且库内尚无已存渠道时，同事务写入 `settings.model_onboarding = { status: 'pending' }`（保存渠道收敛为 `completed`，调 `POST /v1/console/settings/models/onboarding/skip` 幂等置为 `skipped`，单向不可逆、不落 `audit_logs`、不进 `transfer` 导出，既有无键实例视为 `false`）。
- **认证防护与浏览器授权**（`auth/`、`routes/device.ts`）：反代后部署须配 `KIOKU_TRUSTED_PROXIES`（从 `X-Forwarded-For` 右侧数）并设 `KIOKU_BIND=127.0.0.1`。登录限流在内存维护（`auth/rateLimit.ts`，15 分钟内每客户端 10 次、每用户名合计 30 次；路径 `/v1/auth` 下绑定密码哈希指纹的签名设备 Cookie `kioku_device` 可越过合计上限），随后进入 scrypt 并发闸门（`auth/passwordGate.ts`，全局 4 并发 + 32 排队、单客户端 2 个，不存在用户名仅占本客户端名额）。浏览器授权（`device_grants`）采用**惰性签发**：审批仅保存访问密钥的场域边界与权限配置并设 60 秒取走窗，命令行轮询 `POST /v1/device/token` 时锁行生成 `api_keys` 并立即删除申请行，明文不落库、不经浏览器；过期与轮询间隔一律在 SQL 中与 `now()` 比较。
- **统一数据库时钟**：有效期与更新时间比较统一用 `withTx` 事务时钟（回调参数 `now` / `transactionMoment`）与 `databaseNow(db)`，不与 JS `Date.now()` 混用。
- **集成测试**：依赖 `KIOKU_TEST_DATABASE_URL`（本地 `docker compose -f docker-compose.dev.yml up -d --build` 后设为 `postgres://kioku:kioku@localhost:55432/kioku`；未设时本地跳过、CI 失败；CI 通过 `KIOKU_TEST_DATABASE_WORKERS=3` 与 `scripts/ci/test-db.sh` 分库并行）。`resetDatabase` 会清空全部业务表并重置内存登录限流。跑集成测试时不要同时开着连同一库的本地服务（pg-boss 会抢任务）。
- 服务端启动时只读一次管理界面的 `index.html`，本地重新构建 `apps/web` 后须重启服务。Mac 非交互 shell 拉镜像用不带 `credsStore` 的 `DOCKER_CONFIG`。
