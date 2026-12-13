# 更新日志

## [未发布]

## [1.4.0] - 2026-12-13

Compatible with `api: 3` and includes 2 incremental database migrations (`0013_credential_index_columns` and `0014_api_key_reveal_permission`, keeping the 15-table flat schema unchanged) that run automatically on startup with no database rebuild required.

### Features

- **Decoupled Credentials, Plaintext Index & MCP Read/Write Loop**: Completely decoupled memories from managed credentials by removing `{{cred:...}}` placeholder parsing and references. Added migration `0013` (`credentials.uris` and `username` derived plaintext index columns with non-fatal startup backfill) and migration `0014` (`can_reveal_credentials` permission on `api_keys` and `device_grants` enforced by schema, DB `CHECK`, and `PATCH` cascade guards). Enhanced `kioku_list_credentials` with URL/keyword ranking and added `kioku_save_credential` (with 409 non-secret conflict summaries, optimistic locking, and primary-field protection) and `kioku_reveal_credential` (with rate limiting and audit logging), plus bounded LRU `turn_buffer` scrubbing to prevent secret leakage and centralized URL/DSN credential stripping in `@kioku/contracts` (#306).
- **Credentials Workspace Overhaul & Plaintext Field Visibility**: Rebuilt the Credentials page with a multi-select tag cloud, three-line summary rows, a single-column detail workspace with an on-demand audit drawer, and a unified Credential Fields editor supporting default field renaming, per-field secret/plaintext toggles, default-expanded `secret: false` values, multi-URL editing, and `+N` realm badges; consolidated duplicated form/button styles across the console (#307).
- **Server-Locale Writing Policy**: Propagated the instance default locale (`settings.locale`, falling back to `KIOKU_LOCALE` / `KIOKU_LANG` / `en`) into `/v1/mcp` and `session.start` independently of request `Accept-Language`, guiding agents to write natural-language memory and credential fields in the instance default language while keeping proper nouns, code, URLs, and identifiers intact (#309).
- **Dedicated Security & Change Log and Credentials Access Log**: Promoted system-level Security & Change Log (excluding credentials) to its own Settings tab (`/settings/audit`, 3 groups / 9 items) with category and denied/error filters; added a top-level `All credentials / Access log` switcher (`/credentials?view=logs`) showing access and mutation history across all credentials (including deleted credentials and revoked API keys via `GET /v1/console/keys?includeRevoked=true`), multi-value `AuditLogQuery` filters, and responsive filter popovers on narrow viewports (#310).
- **Upgraded About Page, System Info & Three-Channel Update Checks**: Added read-only `GET /v1/console/system` returning build metadata, Node runtime/uptime, PostgreSQL version and `pgvector`/`zhparser` extension status, irreversible master key fingerprint (`keyId`), log level, default locale, data counts, and database size without exposing DSNs or secrets. Added `stable` / `edge` / `dev` update checking (`POST /v1/console/system/check-update`, `PUT /v1/console/settings/update-check`) with strict SemVer 2.0 comparison, 24h success / 5m failure caching, 30s manual cooldown, and `KIOKU_CHECK_UPDATES=false` opt-out. Added one-click sanitized diagnostic copy and clickable non-release badges in the header (#311, #312).

### Bug Fixes & Refinements

- **Scheduled Organize Failure Backoff, Fatal Pause & Grouped Retries**: Added stepped backoff (`2h` / `6h` / `12h` / `24h`) after scheduled organize failures and automatic pause on upstream fatal errors (auth, missing model, quota exhaustion) with automatic resume upon model config updates, re-enable, or successful runs. Automatically resolved older failed runs when a covering run succeeds cleanly, rolled back `retriedByRunId` on queue removal/clear/cancel/circuit-break aborts, and grouped consecutive matching failures in the background task popover for one-click group retry or dismissal (#313).
- **Streamlined Organize Secret Notices & Unified Trilingual Terminology**: Simplified suspected-secret hints during memory organization to lightweight location markers (removing `maskedSnippet` and blocking confirmation modals) and standardized trilingual credential-permission terminology to `Disabled / Inject only / Inject & read plaintext` and `Allow credential injection / Allow reading credential plaintext` (#308).
- **Header Spacing, Nested Account Submenus & About Page Alignment**: Refined header brand-to-badge spacing (down to `360px` viewports), refactored the desktop account dropdown into nested Theme/Language submenus with keyboard-accessible version footer (`Kioku <version/short-commit> [badge] >`) mirrored in the mobile drawer, moved the auto-check toggle and check-update button into the About `Version & Build` section header, merged current version and commit display with inline up-to-date status for non-`dev` channels, and unified centerline alignment across locales and screen widths (#314).

---

兼容 `api: 3`，包含 2 个增量数据库迁移（`0013_credential_index_columns` 与 `0014_api_key_reveal_permission`，保持 15 张扁平表结构不变），服务启动时自动完成迁移，无需重建库。

### 新功能

- **凭据彻底解耦、明文索引与 MCP 存取闭环**：彻底移除记忆与凭据的 `{{cred:...}}` 占位符耦合与引用逻辑；新增迁移 `0013`（`credentials.uris` / `username` 明文派生索引列与启动期非致命回填）与迁移 `0014`（`api_keys` / `device_grants` 独立 `can_reveal_credentials` 权限位及三层非法组合约束）；新增并完善 MCP 凭据三工具（增强 `kioku_list_credentials` 网址/关键词排序，新增 `kioku_save_credential` 支持 409 非密冲突摘要、乐观锁与模板主字段保护，新增 `kioku_reveal_credential` 支持限频与强审计读取），并接入有界 LRU 对话回洗（`turn_buffer` 防明文泄露）及 `@kioku/contracts` 统一网址/DSN 去口令校验（#306）。
- **重构凭据管理工作台与默认展开明文字段**：改版凭据页为左栏多选标签云、中栏三行信息卡片与单栏详情工作台（访问与变更记录收进右侧按需抽屉），合并「凭据字段」编辑区支持重命名默认字段、逐项切换机密/明文、控制台默认展开 `secret: false` 明文值、多网址逐行增删与多场域 `+N` 折叠，并统一全站表单与按钮高度基线（#307）。
- **约束记忆与凭据写入语言跟随服务默认语言**：将实例默认语言（`settings.locale`，兜底 `KIOKU_LOCALE` / `KIOKU_LANG` / `en`）透传至 `/v1/mcp` 与 `session.start` 并与客户端 `Accept-Language` 解耦，在写入工具与启动引导中明确自然语言内容跟随服务默认语言、专有名词/代码/网址与标识保持原样（#309）。
- **分离凭据访问记录与设置安全变更日志**：将「安全与变更记录」升级为设置独立二级项 `/settings/audit`（3 组 9 项，固定排除凭据事件，支持分类与仅看拒绝/异常筛选）；凭据页新增顶层「全部凭据 / 访问记录」（`/credentials?view=logs`）切换，集中查看全部凭据（含已删除凭据与经 `GET /v1/console/keys?includeRevoked=true` 纳入的已吊销密钥来源）记录，并补齐多值查询参数与窄屏筛选弹层（#310）。
- **升级关于页系统信息与三通道新版本检测**：新增只读 `GET /v1/console/system` 返回构建信息、Node 运行时与时长、PostgreSQL 版本与 `pgvector`/`zhparser` 扩展状态、主密钥不可逆指纹（`keyId`）、日志级别、默认语言、数据规模与库体积（绝不返回连接串或密钥）；新增 `stable` / `edge` / `dev` 三通道版本检测（`POST /v1/console/system/check-update`、`PUT /v1/console/settings/update-check`，含严格 SemVer 2.0 比较、24 小时成功 / 5 分钟失败缓存、30 秒防连点冷却与 `KIOKU_CHECK_UPDATES=false` 开关），并在关于页提供一键复制脱敏诊断信息与顶栏非正式构建微标（#311、#312）。

### 问题修复与优化

- **定时整理失败退避暂停、同范围异常自动结案与分组重试**：常规三模式定时整理失败后按 `2h` / `6h` / `12h` / `24h` 阶梯退避；命中上游致命故障（鉴权、模型不存在、额度熔断）时自动暂停全部定时巡检与追赶，在对话模型更新、重新启用或有效运行成功后自动恢复；同范围无错完成后自动结案历史失败并在移出/清空/取消/熔断中止时完整回滚 `retriedByRunId`；后台任务异常区按默认重试范围聚合连续失败卡片，支持整组一键重试或忽略并联动运行/排队状态（#313）。
- **简化整理疑似凭据提示与统一三语权限用词**：整理记忆中疑似凭据改为仅保留位置标记与轻量提示（移除 `maskedSnippet` 与阻断确认弹窗），并将全站三语凭据权限用词统一为「禁止 / 仅注入 / 注入与读取明文」「允许凭据注入 / 允许读取凭据明文」（#308）。
- **优化顶栏间距、个人菜单二级子菜单与关于页排版**：调整顶栏品牌标与非正式微标间距并消除 `360px` 英文顶栏重叠；桌面个人菜单升级为二级子菜单（主题/语言展示当前值并修正左对齐、键盘方向键可达底栏版本号入口 `Kioku <版本/短提交> [微标] >`），移动端抽屉同步统一；关于页将「自动检测」与「检查更新」收拢至「版本与构建」标题右侧，合并当前版本与提交指纹并在非 `dev` 渠道最新态内联展示，统一全页跨语言与窄屏中线对齐（#314）。

## [1.3.0] - 2026-12-10

Compatible with `api: 3` with no database migrations required (remains on the 15-table flat schema `0000`–`0012`).

### Features

- **Oh My Pi (`omp`) Runtime Support**: Registered `'omp'` (`Oh My Pi`) across shared contracts (`RUNTIME_FAMILIES`), server focus synthesis (`AGENT_RUNTIMES`, inheriting `focus.runtimes = ['omp']` with exclusive isolation from upstream `pi`), actor display metadata, and `session.start` host context limits (`11,000` chars, returning standard `return_value`), unlocking browser device authorization (`/v1/device/*`, including parallel `pi` + `omp` grants), access key issuance, and `/v1/whoami`. Added the `Oh My Pi` label and original monochrome geometric π outline icon in the Web Console, and updated trilingual READMEs and design documentation (#304).

---

兼容 `api: 3`，不包含数据库迁移（沿用 15 表扁平架构 `0000`–`0012`），可直接平滑升级。

### 新功能

- **新增 Oh My Pi（`omp`）运行时支持**：在共享契约（`RUNTIME_FAMILIES`）、服务端焦点合成（`AGENT_RUNTIMES`，自动继承 `focus.runtimes = ['omp']` 并与上游 `pi` 专属记忆互斥隔离）、操作者展示名及 `session.start` 上下文上限（`11,000` 字，保持 `return_value` 通用输出）中注册 `omp`（`Oh My Pi`），支持浏览器设备授权（`/v1/device/*`，含与 `pi` 同批并行授权）、访问密钥签发与 `/v1/whoami` 接入；管理界面补齐 `Oh My Pi` 展示名与原创单色几何 π 轮廓图标，并同步三语 README 与总体设计文档（#304）。

## [1.2.0] - 2026-12-10

Compatible with `api: 3` and includes 2 incremental database migrations (`0011_recall_attribution` and `0012_dream_suggestion_priority`, keeping the 15-table flat schema unchanged) that run automatically on startup with no database rebuild required.

### Features

- **Write-Time Directive Conflict Detection & Suggestion Priority Ordering**: Added migration `0012` (`dream_suggestions.priority`) and fail-open conflict detection when new workflow `directives` are extracted from session episodes—querying active memories via pgvector HNSW under strict API-key read intersections and `canFlowRealmInto` realm-flow guards, verifying contradictions in a single `fast`-slot call, and queuing up to 3 high-priority (`priority = 100`) section-patch `update` suggestions with wikilink/credential integrity checks. Updated Organize inbox ordering to deterministic `priority DESC -> impact rank -> createdAt DESC -> id DESC` (#297).
- **Unbiased Recall Attribution & Calibratable Hybrid Threshold**: Added migration `0011` (`entries.recall_injected_count`, `recall_used_count`, `last_recalled_at`, `turn_buffer.recalled_short_ids`) for zero-extra-LLM-call recall usage attribution during episode extraction (strict key-intersection fail-closed, anti-echo prompt rules, and batched SQL counter updates that never bump `version` or `updated_at`). Added optional `KIOKU_RECALL_MIN_SCORE` (`[0, 1]`) for calibrating hybrid vector recall thresholds while preserving pure-BM25 fallback and 1-hop link expansion (#296).

### Performance

- **Concurrent Recall, True Cosine Backfill & Model Resilience**: Parallelized query embedding with BM25 retrieval and backfilled true cosine similarity for BM25-only hits in a single query (eliminating false `0.35` penalties); added canary cosine verification (`>= 0.99`) when changing `baseUrl` for the same embedding model to preserve existing vectors; added a persistent `undici` keep-alive pool with 1,200 ms hedged `recall_prompt` embeddings; and added automatic reasoning-effort step-down on `length_limit` (`max/xhigh -> high -> medium`) with task-level `maxTokens` and adaptive streaming idle timeouts (#294).
- **8,000-Char Embedding Window & Batched Vector Indexing**: Expanded `EMBEDDING_CONTENT_MAX_CHARS` from `2,500` to `8,000` (appending `##` outlines past 8,000 chars with automatic per-model `embedding_text_version` incremental re-indexing for changed long entries); added `24,000`-char batch packing, multi-row bulk vector upserts, and binary-split isolation with `2,500`-char fallback on upstream context-length rejections (#295).
- **Queue Notification Tuning, Stale Bucket Catch-up & Rejected Tombstones**: Enabled PostgreSQL `useListenNotify` on `pg-boss` queues (`pollingIntervalSeconds: 60` on hourly cron queues) and guarded `api_keys.last_used_at` updates to reduce idle commits and row-lock contention; added exponential-backoff catch-up windows for stale unextracted `turn_buffer` buckets; kept lightweight 30–180 day fingerprint tombstones for rejected suggestions while stripping large payloads; and switched large-set cleanup queries to single-array `sql.param` bindings (#293).
- **Lean Archive Snapshots, Deduplicated Vector Pairs & Precompressed Web Assets**: Trimmed `archive_note` event snapshots to `{ realms }` metadata, deduplicated symmetric seed pairs in cross-memory vector discovery, removed 65,535-parameter limits in hygiene sweeps, and added zero-dependency build-time Brotli + Gzip precompression for static Web Console assets served via `serveStatic({ precompressed: true })` (#292).

### Bug Fixes

- **Rolling Episode Signal Retention & Head-Tail Reply Clipping**: Prioritized newly extracted `facts` and `directives` when rolling episode slots reach the 5-item cap (evicting oldest unrepeated items while keeping empty-output fallback protection), and introduced UTF-16 surrogate-safe `clipHeadTail` with two-phase adaptive reply budgets (`300`–`600` chars) so long replies retain conclusions without crowding out recent turns (#291).
- **Wikilink Relation Sanitization & Preview Parity**: Centralized `sanitizeLinkRelation` to strip generic English placeholder relations (`related`, `depends_on`, `see_also`, etc.) across suggestion parsing, merging, and UI previews so link previews match persisted Markdown (#299).
- **Memory Metadata Wrapping Alignment**: Fixed stray leading separators and vertical label alignment when memory metadata rows and topic tags wrap across multiple lines (#289).

### Documentation

- **Trilingual User Docs, Lore Migration Guide & Community Link**: Added the end-to-end Lore to Kioku migration guide (`docs/migrate-from-lore.md`), established 1:1 trilingual (`en`, `zh-CN`, `zh-TW`) user documentation under `docs/zh-CN/` and `docs/zh-TW/` with language switchers and parity checks, and added the LINUX DO community link across all three READMEs (#300, #301, #302).

---

兼容 `api: 3`，包含 2 个增量数据库迁移（`0011_recall_attribution` 与 `0012_dream_suggestion_priority`，保持 15 张扁平表结构不变），服务启动时自动完成迁移，无需重建库。

### 新功能

- **写入时指令冲突检测与待确认建议优先级排序**：新增迁移 `0012`（`dream_suggestions.priority`）与全链路 fail-open 的写入时指令冲突检测——当会话摘要抽出新的工作流指令（`directives`）时，在访问密钥权限交集与 `canFlowRealmInto` 场域流向守卫下经 pgvector HNSW 回查 Top-5 正式记忆，由 `fast` 槽位单次校验明确矛盾并生成至多 3 条 `priority = 100` 的局部补丁更新建议（校验双链/凭据完整性与明文前缀拦截）；整理收件箱改为按 `priority DESC → 影响层级 → createdAt DESC → id DESC` 确定性排序（#297）。
- **无偏召回使用归因与可标定混合阈值**：新增迁移 `0011`（`entries.recall_injected_count` / `recall_used_count` / `last_recalled_at` 与 `turn_buffer.recalled_short_ids`），在会话摘要抽取流程内以零额外 LLM 调用完成无偏使用归因（严格按组内密钥交集 fail-closed、防回声提示词约束、批量 SQL 累加计数且不改动 `version`/`updated_at`）；新增可选环境变量 `KIOKU_RECALL_MIN_SCORE`（`[0, 1]`）用于按嵌入模型标定混合检索阈值，同时保持纯 BM25 回退与一跳双链扩散行为不变（#296）。

### 性能优化

- **并发召回、真余弦补算与模型容错降档**：混合召回改为并发执行查询向量化与 BM25 检索，对仅全文命中单次补算真实余弦（消除未进向量 Top-32 时的 `0.35` 误折损）；同模型仅更换 `baseUrl` 时并发执行金丝雀余弦校验（`>= 0.99`），确认空间一致时跳过清库回填；引入固定版本 `undici` 长连接池与 `1,200 ms` 对冲 `recall_prompt` 嵌入请求；为整理任务新增遇 `length_limit` 时思考等级自动降档（`max/xhigh → high → medium`）、任务级 `maxTokens` 与自适应流式空闲超时（#294）。
- **扩大嵌入正文上限至 8,000 字与批嵌入优化**：将 `EMBEDDING_CONTENT_MAX_CHARS` 从 `2,500` 扩至 `8,000`（超长文本继续附带 `##` 小节纲要，并按模型持久化 `embedding_text_version` 仅增量重算内容变更的长记忆）；新增 `24,000` 字批打包、单条多行批量 upsert，以及遇上游载荷/上下文长度拒绝时的二分拆批与 `2,500` 字截断降级（#295）。
- **任务队列通知调优、遗留摘要补抽与驳回墓碑**：为 `pg-boss` 队列启用 PostgreSQL 原生 `useListenNotify`（小时级定时队列 `pollingIntervalSeconds: 60`）并为 `api_keys.last_used_at` 补齐过期条件守卫，显著降低空闲提交与行锁争用；在每小时清理中增加指数退避三窗口补抽遗留 `turn_buffer` 桶；将 30–180 天已驳回建议收敛为轻量指纹墓碑并清空大载荷列；大集合清理查询统一改用单数组 `sql.param` 绑定消除 65,535 参数上限（#293）。
- **精简归档快照、向量配对去重与静态资源预压缩**：将 `archive_note` 事件快照精简为权限所需的 `{ realms }` 元数据；跨记忆向量配对去除双种子对称重复边，消除结构检查 65,535 参数上限；前端生产构建启用零第三方依赖的 Brotli + Gzip 预压缩并由服务端 `serveStatic({ precompressed: true })` 直接托管（#292）。

### 问题修复

- **修复滚动摘要信号满槽丢弃与回复截断丢尾**：滚动合并满 5 槽时改为新信号优先并淘汰最旧未重申项（保留空输出保底）；新增 UTF-16 代理对安全的 `clipHeadTail` 头尾截断与两阶段自适应回复预算（`300`–`600` 字），在保住结尾结论的同时不挤占近期轮次（#291）。
- **统一清洗双链通用英文占位关系词并对齐写入预览**：抽出公共 `sanitizeLinkRelation` 统一过滤入库、合并与界面展示中的英文占位关系词（如 `related`、`depends_on`、`see_also`），确保写入预览与后端实际落盘一致（#299）。
- **修复记忆元信息条折行对齐**：消除桌面与移动端元信息条折行时的行首孤立竖线，并对齐多行主题标签折行时的标签位置（#289）。

### 文档

- **补齐三语用户文档、Lore 迁移指南与社区链接**：新增端到端从 Lore 迁移到 Kioku 指南（`docs/zh-CN/migrate-from-lore.md`），确立并补齐 `docs/zh-CN/` 与 `docs/zh-TW/` 三语 1:1 对齐用户文档及语言切换栏校验脚本，并在三份 README 补充 LINUX DO 开源社区链接（#300、#301、#302）。

## [1.1.1] - 2026-12-07

Compatible with `api: 3` with no database migrations required (remains on the 15-table flat schema `0000`–`0010`).

### Features

- **Server Build Metadata on `/v1/health`**: Extended `HealthResponse` and `UnavailableHealthResponse` (both 200 and 503 diagnostic states) with optional `commit` and `builtAt` fields alongside `version`, enabling CLI tools and unauthenticated health checks to display exact release or `edge` build metadata while staying backward-compatible with older clients (#286).
- **Unified Reading Mode & Structured Episode Signals Editor**: Standardized detail headers, metadata rows, action bars, and fixed-canvas reading alignment across Memories (all entries, recent episodes, and trash) and Credentials, eliminating horizontal layout shifts and duplicate history blocks. Added a structured two-group `Preferences / Facts` editor for episode signal notes (with legacy plain-text preservation and instant switching), and surfaced move-in time, scheduled auto-purge date, and remaining days in Trash (#287).

### Bug Fixes

- **Left-Rail View Switching Sync**: Fixed stale entry selection and spurious out-of-filter banners when switching views in the Memories sidebar by aligning view transitions with sorted query results and clearing the selected ID on empty views (#287).

---

兼容 `api: 3`，不包含数据库迁移（沿用 15 表扁平架构 `0000`–`0010`），可直接平滑升级。

### 新功能

- **健康检查接口返回构建提交与时间**：为 `GET /v1/health`（含正常 200 与 `missing`/`unavailable`/`failed` 503 诊断态）新增可选 `commit` 与 `builtAt` 字段，便于命令行工具与未登录探针准确展示正式版及 `edge` 镜像构建信息，并向后兼容旧版客户端（#286）。
- **统一记忆与凭据详情阅读态及摘要信号编辑器**：统一记忆三视图（全部记忆 / 近期摘要 / 回收站）与凭据详情的顶栏原语、元信息条、操作栏与宽屏 `1320px` 固定阅读画布，消除切换视图时的横向跳动与重复历史记录块；近期摘要编辑态新增「偏好 / 事实」双组信号要点编辑器（保留旧版纯文本并支持一键切换）；回收站展示移入时间、预计自动彻底删除日期与剩余天数（#287）。

### 问题修复

- **修复左轨切换视图残留旧记忆**：切换记忆页左侧视图时按当前排序结果对齐自动选中首条，切至空视图自动清空选中 ID 并消除「当前查看的记忆不在当前筛选结果内」提示闪烁（#287）。

## [1.1.0] - 2026-12-04

Compatible with `api: 3` and includes 1 incremental database migration (`0010_audit_logs`, expanding the flat schema from 14 to 15 tables) that runs automatically on startup with no database rebuild required.

### Features

- **Post-Setup Model Onboarding & Quick Setup Reuse**: Extended browser setup to a 3-step flow (`Database -> Account -> Models` at `/onboarding`) with a single-channel default form, optional separate embedding endpoint, instant 1024-dimension connection testing, and a zero-DDL `settings.model_onboarding` state that leaves existing deployments untouched. Added a one-click "Configure later" skip path with clear trade-off notices, non-blocking allowlist routing (preserving `/authorize` and `/settings/*`), dismissible reminders, and quick-setup reuse on an empty Model Library (#284).
- **Structured NDJSON Logging & Lightweight Security Audit**: Added zero-dependency NDJSON stdout operational logs (`KIOKU_LOG_LEVEL`), an always-on audit event channel, migration `0010` (`audit_logs` table + `credentials.last_used_at`), 19 persisted high-risk security actions (90-day retention, denied-access rate limiting, excluded from exports), and read-only Security & Change Activity views in Credentials and Account Settings (#271, #272, #274, #279, #281, #283).
- **Exact Literal Search, Atomic Multi-Block Patches & Wikilink Ergonomics**: Added deterministic `mode="exact"` literal search with pagination to `recall` and `kioku_search`; added atomic multi-block `patches` with deletion replacement to `kioku_update`; standardized bare `[[m-xxxxxx]]` wikilinks with boot external-link title resolution; and resolved dead-link cleanup deadlocks with full broken-link visibility (#273, #276, #278, #280, #283).
- **Hob Runtime & Permission-Aware MCP Tooling**: Added built-in Hob runtime support, pruned MCP tools and boot guidance according to API key write permissions, and completed startup parameter coverage (#269).

### Bug Fixes & Maintenance

- **Episode Queue Backoff & Recall Embedding Timeout**: Fixed zero-delay hot retries on the `extract-episode` queue and relaxed recall embedding timeouts (#270).
- **Schema Cleanup & Release Pipeline Resilience**: Removed the deprecated `spaceName` field from `SetupRequest`, cleaned up legacy terminology and retired Python SDK gate branches, and prevented Docker Hub description sync failures from blocking multi-arch image publication (#268, #275, #277, #282).

---

兼容 `api: 3`，包含 1 个增量数据库迁移（`0010_audit_logs`，扁平架构由 14 表扩展至 15 表），服务启动时自动完成迁移，无需重建库。

### 新功能

- **初始化模型配置引导与快速配置复用**：将浏览器初始化扩展为三步流程（`数据库 → 账号 → 模型配置`，独立路由 `/onboarding`），提供默认单渠道四字段、按需展开独立嵌入接口、即时 1024 维连接测试及零 DDL 的 `settings.model_onboarding` 单向收敛状态（存量老实例升级无扰）；支持随时点击「稍后配置」跳过并如实告知能力边界，路由白名单放行 `/authorize` 与 `/settings/*`，并在模型库 0 渠道空态复用同一快速配置表单，补齐记忆页双缺轻提示及整理页/随手记/编辑页就地配置入口（#284）。
- **结构化 NDJSON 运行日志与轻量安全审计**：新增受 `KIOKU_LOG_LEVEL` 控制的零依赖 NDJSON stdout 运行日志与常开审计通道，新增迁移 `0010`（`audit_logs` 窄表与 `credentials.last_used_at` 列），为 19 个高危安全动作落库留痕（90 天自动清理、拒绝访问限频、绝不进入数据导出），并在凭据详情页与账号设置页内嵌只读安全与变更记录视图（#271、#272、#274、#279、#281、#283）。
- **精确字面检索、原子多块补丁与双链体验完善**：`recall` 与 `kioku_search` 新增 `mode="exact"` 精确字面匹配与分页；`kioku_update` 新增原子多块 `patches` 与删除替换支持；规范默认裸双链 `[[m-xxxxxx]]` 与启动外链标题索引；解除死链清理死锁并补齐断链可见性（#273、#276、#278、#280、#283）。
- **内置 Hob 运行时与按权限裁剪 MCP 工具**：新增内置 Hob 运行时支持，按访问密钥写权限裁剪 MCP 工具集与启动引导，并补齐启动配置参数（#269）。

### 问题修复与清理

- **修复摘要队列热重试并放宽召回嵌入超时**：为 `extract-episode` 队列补充非零指数退避，放宽召回嵌入超时阈值（#270）。
- **清理废弃字段与加固镜像发布流水线**：移除 `SetupRequest` 废弃的 `spaceName` 字段，清理旧概念残留与已废弃的 Python SDK 门禁分支，并避免 Docker Hub 描述同步失败阻断多架构镜像发布（#268、#275、#277、#282）。

## [1.0.0] - 2026-12-03

First `v1.0.0` release. Compatible with `api: 3` and includes 6 incremental database migrations (`0004`–`0009`) that run automatically on startup with no database rebuild required.

### Features

- **Global Trilingual i18n & English-First Docs**: Added full English (`en`), Simplified Chinese (`zh-CN`), and Traditional Chinese (`zh-TW`) support across the server, management console, and `kioku-ctl` (`--lang`, `Accept-Language`, and instance locale), and switched user-facing documentation and release notes to English-first (#238, #239).
- **Homomorphic Three-Column Paper-and-Ink Console**: Rebuilt Memories, Organize, Credentials, and Settings into a unified responsive three-column workspace with inline header editing, global command palette, block-synchronized Diff viewer, streamlined Version History drawer, embedded password visibility toggles, and a dedicated About page (#204, #205, #207, #210, #211, #231, #232, #233, #234, #235, #236, #256, #262, #264).
- **Model Library, 3-Slot Feature Routing & Usage Telemetry**: Decoupled model configuration into a multi-provider Model Library and 3-slot Feature Routing (`embedding`, `organize`, `fast`), with paginated model call logs, daily usage aggregation, trend charts, and real-time cost estimation based on current pricing (#215, #218, #222, #224).
- **Composite Encrypted Credentials, Tags & CLI Endpoints**: Upgraded managed credentials to unified encrypted key-value objects (up to 32 named fields) with optional `tags` filtering, strict field resolution without silent fallback, plaintext secret warnings during organization, and CLI read/write endpoints (#209, #212, #257, #258).
- **Three-Slot Rolling Session Episodes & Cross-Session Habit Extraction**: Upgraded episode extraction to structured `{ summary, facts, directives }` sorting with same-session rolling aggregation, idempotent turn deduplication, signal-targeted vector indexing, cross-session repeated preference distillation, and organized/unorganized episode subtrees (#198, #199, #200, #203, #240, #241, #242).
- **Sequential Organize Queue, Merged Suggestions & Re-Organize**: Added a sequential background organize queue with surfaced errors and one-click retry, per-entry suggestion merging, safe batch approval, and targeted re-organization that bypasses previous fingerprints (#208, #214, #244).
- **Startup Diagnostics, Write-Permission Preflight & Setup Flow**: Introduced a structured read-only `failed` diagnostic state for invalid DSNs, missing extensions, missing schema/table write permissions, pre-baseline databases, or master key mismatches, with hot-recovery retry (`POST /v1/setup/database/retry`) (#263).
- **Built-in ZCode Runtime & Resident Budget Governance**: Added built-in ZCode runtime and host hook protocol support, grouped resident boot budget controls, and clickable wikilink chips (#193, #194).

### Performance

- **Organize Circuit Breaker, Fast-Slot Offloading & Query Optimization**: Added upstream fatal-error circuit breaking, offloaded lightweight organize passes to the `fast` model slot with prompt caching, trimmed boot guidance and skipped pure-acknowledgment recalls, and optimized organize queries, pending-count caching, and telemetry batching (#219, #220, #253).

### Bug Fixes

- **Restricted Key Write Boundary & Retrieval Scoring**: Enforced `allowed_realms` write boundaries on entry mutations and removed the score penalty for pure full-text fallback when embeddings are unavailable or pending (#196).
- **Evergreen Memory Writing & Organization Prompts**: Unified trilingual memory writing and organization prompts to keep memory bodies evergreen without transitional "changed from X to Y" phrasing (#265).
- **Responsive Layout, Touch Targets, Accessibility & Unsaved Guards**: Fixed overflow across viewports, unified touch targets and accessibility labels, preserved read-failure states, and strengthened conflict recovery and unsaved-changes guards (#213, #216, #217, #221, #223, #245, #246, #249, #251, #255, #259).

---

首个正式大版本。兼容 `api: 3`，包含 6 个增量数据库迁移（`0004`–`0009`），服务启动时自动完成迁移，无需重建库。

### 新功能

- **全局三语国际化与默认英文文档**：服务端、管理界面与 `kioku-ctl` 全面支持英文（`en`）、简体中文（`zh-CN`）与繁体中文（`zh-TW`），支持 `--lang`、`Accept-Language` 与实例默认语言，并将对外文档与发布说明切换为英文优先（#238、#239）。
- **同构三栏纸墨工作台重构**：记忆、整理、凭据与设置重构为统一响应式三栏工作台，支持头部行内直改、全局命令面板、变更块滚动同步与整块湖蓝高亮 Diff、精简版版本历史抽屉、框内密码显隐切换与独立「关于」页（#204、#205、#207、#210、#211、#231、#232、#233、#234、#235、#236、#256、#262、#264）。
- **解耦模型库、三槽位功能选用与调用用量统计**：将模型配置拆分为多供应方模型库与三槽位功能选用（嵌入 / 整理 / 轻量），新增模型调用明细日志、按日用量聚合、趋势图表与按当前单价实时估算费用（#215、#218、#222、#224）。
- **复合托管凭据、标签筛选与命令行读写**：托管凭据升级为统一全量密文键值对对象（最多 32 个命名字段），支持可选 `tags` 筛选、严格字段解析（缺失不静默回退主值）、整理阶段疑似明文告警以及命令行读写接口（#209、#212、#257、#258）。
- **三槽滚动会话摘要与跨会话习惯拾遗**：会话摘要升级为 `{ summary, facts, directives }` 三槽结构化分拣，支持同会话滚动聚合、轮次幂等去重、信号定向向量化、跨会话重复偏好拾遗以及已整理/未整理摘要子树展示（#198、#199、#200、#203、#240、#241、#242）。
- **顺序整理队列、同记忆建议合并与重新整理**：新增后台顺序整理队列、抽屉异常置顶与一键重试，支持同记忆多源建议合并、分级安全快批以及穿透指纹的定向重新整理（#208、#214、#244）。
- **启动诊断态、写权限预检与初始化交互**：连接串格式无效、缺扩展、缺写权限、旧架构库或主密钥不匹配时统一进入只读诊断态 `failed` 并展示结构化检查表，支持热恢复重试（`POST /v1/setup/database/retry`）（#263）。
- **内置 ZCode 运行时与常驻预算治理**：新增内置 ZCode 运行时及宿主钩子输出协议支持，补齐常驻预算分组治理与双链芯片超链化（#193、#194）。

### 性能优化

- **整理熔断、轻量槽位下沉与查询优化**：新增上游致命故障熔断、将轻量整理下沉至 `fast` 槽位并接入提示词缓存，精简启动引导、跳过纯确认类召回，并优化整理全表查询、待规范计数缓存与遥测批量写入（#219、#220、#253）。

### 问题修复

- **受限密钥写边界与检索计分修复**：加固受限密钥的 `allowed_realms` 写边界校验，移除向量缺失或超时降级纯全文检索时的分数折损（#196）。
- **统一记忆写入与整理提示词规范**：三语写入与整理提示词统一要求正文只保留现行状态，不再夹带「由 X 改为 Y」等变更过渡语（#265）。
- **多端响应式、无障碍与防丢稿修复**：修复窄栏与顶栏断点溢出，统一触控热区与无障碍标签，保留加载失败态并强化冲突恢复与未保存守卫（#213、#216、#217、#221、#223、#245、#246、#249、#251、#255、#259）。

## [0.7.0] - 2026-11-27

兼容 `api: 3`，包含 3 个增量数据库迁移（`0001`–`0003`），服务启动时自动完成迁移，无需重建库。

### 新功能

- **启动加载三态分层与终端预览器**：将常驻方式细分为「不常驻 / 仅列目录 / 展开全文」（`none` / `index` / `full`），默认提供 7,000 字全文展开预算与独立 3,000 字目录槽，按场景精准度分桶（项目/客户端 > 环境/场域 > 全局且全局不超过 50%）并去冲突编译；新增访问密钥 `focus_realms` 启动聚焦配置（与 `allowed_realms` 安全边界解耦）及管理界面终端启动预览器（#178）。
- **跨记忆四阶段整理与三模式独立定时**：升级后台整理为增量整理、查重与关联（跨记忆四阶段漏斗）、规范整理三模式，支持各自独立的定时开关与周期配置；新增双链补全与启动加载调整建议，应用重复合并时在事务内自动重定向全库反链；编辑页新增不占全局整理锁的单条流式规范与查重/关联抽屉，记忆列表支持批量选条整理（#180、#182）。
- **记忆全宽抽屉、随手记归并与单轮按说明微调**：管理界面记忆页重构为全宽清单 + Side Peek 详情抽屉与单行五分段筛选；新增「随手记」自动归并（`⌘J` / `⌘K`），基于局部补丁生成 diff 预览、双链与凭据占位符完整性护栏并支持一键撤销；记忆详情页与待处理建议新增「按说明微调」，支持单轮自然语言指令定向修订正文与标签（#173、#191）。
- **规范记忆结构与语义化变更历史**：词条补充概要、最近核实时间与最近变更说明并升级全文检索字段权重，变更历史分离语义摘要与结构化差异，双链支持关系类型与上下文摘录，新增 `kioku_history` MCP 工具（#174）。
- **写入与提炼主机边界精度及主对话纠偏**：会话摘要抽取与后台整理透传设备与终端身份，禁止将单机环境特例泛化为全局规则，并强化主对话中通过 `kioku_update` 局部补丁与收紧标签直接纠偏的闭环（#189）。
- **待处理速审台账与常驻后台任务中心**：待处理页重构为默认全折叠的四列速审台账与展开检视双栏布局，区分安全项一键应用与高风险项展开核对；顶栏新增常驻后台任务中心抽屉，支持实时进度查看、整理与向量补齐任务取消（已产出建议安全落库）、最近 20 条统一运行记录及界面筛选状态记忆（#181、#184）。
- **对话模型思考等级、分层重试与存量规范并发容错**：对话与整理模型支持 8 档思考等级、协议请求参数预览与按任务覆盖（快速 / 整理），新增 `ModelClientError` 分层重试、429 共享冷却、熔断与「仅重试失败项」；存量规范整理升级为 3 路受控并发、流式保活与批次选择（#175、#177、#182）。
- **全站语义图标统一与界面细节打磨**：全站 45 处页面与弹窗统一补全打包内置的 Lucide 语义图标，登录设备列表新增系统与浏览器识别，修复图标基线偏移并统一表单控件高度（#183）。

### 问题修复

- **修复对话模型输出截断并完善动态预算与分批重试**：截断错误补充实际输出与请求上限明细，解决默认思考档位及 `reasoning_effort` 降级后输出余量为零的问题；遇截断自动扩容重试一次并自适应降级上游参数上限；增量整理缩小单批容量、将邻居条目纳入 20,000 字输入预算，遇超限时自动二分拆批隔离失败项（#187）。
- **待处理失败横幅可关闭与任务中心异常展示补全**：待处理页失败横幅新增「关闭」与本地隐藏水位线（有新失败批次到达时自动重新提示），顶栏任务中心将部分失败纳入未读异常角标并展示具体报错原因，清空记录同步收敛页面横幅状态（#188）。
- **优化通知防遮挡与滚动弹窗交互**：全局通知移至底部居中并复用单条横排槽位，不再遮挡右侧操作列；修复「启动加载方式」等纵向滚动弹出层内提示压缩重叠并固定底栏操作按钮；修复对比视图折叠与全文展开失效问题（#176、#185、#186）。

### 工程与发布

- **滚动 `edge` 镜像预发布页**：`main` 镜像构建完成后自动同步更新滚动 `edge` GitHub 预发布页与 `edge` 标签（#172）。

## [0.6.0] - 2026-11-25

### 破坏性变更

- **扁平单人架构与数据库基线重置**：数据库基线重置为 12 张扁平表（`0000_baseline`），启动时检测旧架构库会提示 `pre_baseline` 并拒绝直接迁移，需新建空库后重新初始化部署（#170）。
- **移除多租户与旧版扩展模块**：移除多账号 RBAC、记忆圈、多变体词条、四级敏感级、独立人格、Bitwarden 密码库接入、AstrBot 群聊机器人、Python SDK、测试台、对象存储定时备份、旧版就地升级及 Bearer `/v1/entries*` REST 接口（#170）。
- **服务端接口代际升级为 `api: 3`**：`GET /v1/health` 附带代际标记 `api: 3`，需同步将 `@kioku-memory/cli` 与各平台插件升级至 `v0.6.0`（#170）。

### 新功能

- **扁平记忆模型与双链**：单人自托管 12 表扁平存储（无行级安全限制），每条记忆分配全局唯一不可变短 ID `m-xxxxxx`，正文全量明文存储并支持 `[[m-xxxxxx]]` 双向链接与变更历史版本回退；保留 `kioku_zh` 中文全文检索与 1024 维 pgvector HNSW 向量索引（#170）。
- **在场引擎（`boot` / `recall`）**：启动加载按 16,000 字原子预算去冲突编译常驻记忆，并附带同 `(device_key, project_slug)` 最近 3 条会话摘要；召回融合向量检索与 `kioku_zh` BM25（嵌入不可用自动降级纯全文）、场景亲和加减分与 1 跳双链扩散（#170）。
- **极简托管凭据与同步主密钥轮换**：提供 AES-256-GCM 信封加密 KV 与附加字段托管、`POST /v1/credentials/resolve` 供 `kioku run` 一次性原子取值、`allowed_realms` 失败即拒绝边界，以及启动期同步主密钥校验与 `KIOKU_MASTER_KEY_PREVIOUS` 重封（#170）。
- **会话自动摘要与 4 类待处理整理建议**：`turn.end` 按 `(device_key, project_slug)` 缓冲并在满轮次或空闲后自动抽取会话摘要；后台 `dream` 仅生成 4 类待审核建议（`distill_episode`、`merge_duplicates`、`mark_stale`、`update`），经乐观锁版本号校验后确认应用（#170）。
- **极简 3+1 纸墨管理界面**：重构为「记忆」「待处理」「凭据」「设置（连接与终端 / 模型 / 账号与数据）」3+1 导航并移除旧版 6×4 地层视觉体系；正文编辑集成浏览器本地常见明文前缀提醒，凭据查看不入缓存，一次性密钥弹窗防误关（#170）。
- **数据导入导出与外部 Lore 两步导入**：支持全量 JSON 导出与导入（含可选口令加密托管凭据），以及外部 Lore 服务的两步预览与导入（#170）。
- **MCP 工具结构化返回与安全加固**：Streamable HTTP 8 个 MCP 工具统一附带向后兼容的 `structuredContent`；加固登录防时序与限流竞态、scrypt 并发闸门、设备惰性授权及词条更新/删除的乐观锁原子条件（#170）。

## [0.5.0] - 2026-11-18

### 新功能

- **统一服务端运维命令行 `kioku-ctl`**：将服务端分散的命令行入口收敛为统一的 `kioku-ctl`（容器内可直接执行，源码环境对应 `pnpm --filter @kioku/server ctl`），整合 `backup`（全实例加密备份）、`restore`（全实例恢复）、`import-lore`（Lore 迁移导入）与 `bench`（召回评测），并新增 `status` 本机诊断自检子命令（核对数据库连接、扩展、主密钥与服务运行状态，支持 `--json`）（#164）。

## [0.4.0] - 2026-11-17

### 新功能

- **多服务商模型配置与顺位回退**：将实例模型管理拆分为「模型服务商与条目」和「按用途绑定」，统一支持 `openai-chat`、`openai-responses`、`anthropic`、`gemini`、`ollama` 五种协议格式与思考强度控制；抽取、整理（默认沿用抽取链路或独立自定义）、隐私识别（支持调用已配置对话模型）与嵌入按有序顺位 Fallback；旧版模型设置幂等迁移并保留加密上下文兼容主密钥轮换；测试台对话支持从已配置对话模型条目下拉选择并按协议透传推理块（#162）。
- **敏感内容识别与出站自动脱敏**：扩展多类厂商密钥、连接串、HTTP 请求头、钱包助记词/私钥与核心 PII 识别规则、校验器及自定义白名单，持久化命中摘要并支持后台异步回扫与空间隐私配置（#160）；向外部嵌入、语义查询与抽取/整理模型外发前自动按 `[REDACTED:<KIND>]` 脱敏，同时本地完整保留本人私密原文并提供推荐权限收纳与带二次确认的「抹除敏感段」（#160，#161）。
- **高频记忆晋升建议**：对话抽取补充原话证据校验，后台整理结合累计召回统计提出高频记忆 `promote` 晋升建议（#160）。

### 文档

- **更新接入向导与平台能力说明**：接入文档改用 `npx @kioku-memory/cli` 交互式向导示例，并在平台能力表补齐 Gemini CLI、Antigravity 与 OpenCode（#159）。

## [0.3.0] - 2026-11-16

### 新功能

- **设置页重构与参数可视化**：桌面端改为个人、空间、实例全分组统一双级目录树并按空间与小节分别记忆滚动位置；升级基础设置卡片与状态徽章，保存条支持展开字段级变更对比；在召回、抽取与实例提示设置接入顶部摘要带、启动加载预算堆叠分布图、召回评分权重横向配比与阈值刻度图及分段「仅看已覆盖」过滤条（#156）。
- **补全运行时图标与平台支持**：扩展运行时与平台列表以支持 Gemini CLI 与 Antigravity，并在全站与新建应用界面接入统一的单色轮廓运行时图标与标签展示（#155）。
- **强化主动记忆引导**：MCP `initialize` 响应按应用与实例动态组合主动记忆引导说明，并补充工具描述里的主动查询与写入提示（#155）。
- **导入与导出工作台弹窗化**：将全量导出、空间导入及 Lore 三步迁移计划/结果隔离为专注弹窗，过程细节不再混入设置页正文（#155）。

## [0.2.1] - 2026-11-15

### 问题修复

- **有效期与更新时间统一用数据库的钟**：服务端与数据库不在同一台机器（或隔着虚拟机）时两个时钟会有几毫秒偏差，刚设为过时的记忆不会再短暂地既不在列表里、也不在「已过期」里；导入的记忆时间晚于当前时刻时夹到当前时刻，原时间保留在导入记录里。
- **对话抽取推翻旧事实**：推翻前先按顺序锁住并核对版本；模型读取之后已被改过正文、被推翻或设为过时的事实不再被旧结果推翻，新抽出的那条作为新事实保留。

## [0.2.0] - 2026-11-12

### 新功能

- **一次接入几个平台**：`kioku` 命令行的向导一次申请本机的几个平台，浏览器里只确认一次；确认页逐个列出平台，默认沿用已有的同类应用，可以取消勾选、给每个平台单独设权限。旧版命令行的单平台授权照常可用。
- **whoami 带上空间名与账号显示名**：只给能读本人归属的访问密钥，群聊机器人这类访问密钥拿不到。

### 问题修复

- 初始化页：新部署的空库不再显示「已有 Kioku 的数据」；库里有空间却没有账号时给出提醒。
- 镜像：edge 等 main 上的 CI 通过后才构建；镜像清单不再带构建证明（包页面不再出现 `unknown/unknown`）。

## [0.1.0] - 2026-11-12

第一个公开版本。

### 新功能

- **记忆按归属与敏感级授权**：会话、联系人、本人、应用、人格、通用六类归属，公开、内部、私密、机密四级敏感；访问密钥定上限，会话上下文再收紧，PostgreSQL 行级安全隔开空间。
- **完整的记忆生命周期**：会话开始的启动加载、每轮召回（全文、关键词与向量混合排序）、从对话里抽取事实与会话摘要、后台整理（只提建议，可撤回）、事实的有效期与被取代后的历史。
- **人格**：可以继承、借给多个应用、按群切换。
- **群聊**：群友与群各有一份记忆，跨平台账号可以合并，验证码自助绑定；群里写入的内容进待处理，确认后才算受信。
- **凭据**：记忆正文只放 `{{cred:<标识>}}` 占位符，值由 Kioku 托管或放在连接的 Bitwarden（含 Vaultwarden）；写入前拦下疑似明文的密码并一键转存，`kioku run` 经环境变量把值交给命令；支持写回密码库、到期与轮换。
- **管理界面**：概览、记忆目录与历史、对话与联系人、凭据、待处理、应用与访问密钥的权限表格、召回分析与调试、测试台（模拟调用、场景回放、接真实模型对话，默认在事务里回滚）、变更记录。
- **多账号与空间**：实例管理员建账号，成员可以新建、导入、导出空间，所有者、编辑者、查看者三种角色。
- **接入**：MCP（Streamable HTTP）、生命周期事件与 REST 接口，由 OpenAPI 生成的 Python 客户端；浏览器授权让命令行不经手就拿到访问密钥。各平台插件见 [kioku-plugins](https://github.com/lonelyman0108/kioku-plugins)。
- **从 Lore 迁移**：命令行或管理界面导入，可反复同步。
- **运维**：全实例加密备份与恢复、定时备份到兼容S3的对象存储、保留期清理、主密钥轮换、嵌入模型多渠道与不停机换模型。
- **部署**：GHCR 与 Docker Hub 的双架构镜像，拉镜像的 `compose.yaml`；`DATABASE_URL` 可以不设，在初始化页填数据库（也可用超级用户代建角色与库），初始化码防止抢先初始化；「设置 › 实例 › 系统信息」显示版本、运行环境与数据库，可选检查新版本。
