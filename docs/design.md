# Kioku 总体设计

> 面向单人自托管 Coding Agent 与个人助理的扁平长期记忆与托管凭据服务。架构重置背景与取舍见 [ADR-0004](adr/0004-flat-single-owner-v2.md)。

## 1. 背景与目标

同一位开发者通常在多台设备（macOS、Linux、Windows）、多个代码仓库与多个 Coding Agent（Claude Code、Codex、Gemini CLI、Antigravity、OpenCode、pi、Oh My Pi、Hermes、OpenClaw、Hob、DeepSeek Harness、ZCode 等）之间切换，但各客户端的记忆彼此割裂：

- 对话结束上下文即消失，项目约定与个人习惯需要反复叮嘱；
- 公司电脑与个人电脑共用同一套知识库时，工作凭据与个人记忆需要由服务端硬隔离，而不是靠提示词祈祷不泄露；
- 密码、API Token 若直接写进记忆正文，每次召回都会进入模型上下文与日志。

Kioku 提供一套极简、自托管的单人服务端闭环：

1. **扁平词条，信封强结构、信纸自由化**：每条记忆由服务端自动分配不可变 Base30 短 ID（`m-xxxxxx`），信封维护稳定短标题、可选现行概要（`summary`）、召回时机（`disclosure`）、四维场景标签（`envs`、`realms`、`projects`、`runtimes`）、主题标签（`topics`）、事实核实时间（`verified_at`）与最近变更说明（`last_change_summary`）；正文保持自由 Markdown 并用 `[[m-xxxxxx]]` / `[[m-xxxxxx|语境]]` 建立语境双链，演进历史独立沉入语义化 `entry_events`。
2. **服务端静态硬边界**：访问密钥携带静态 `allowed_realms` 与能力开关（`can_write`、`can_resolve_credentials`、`can_reveal_credentials`），在检索、历史查阅与取值前于服务端 JS 与 SQL 双重裁决；凭据执行失败即拒绝（fail-closed），且明文读取权限严格依赖凭据注入权限（`can_reveal_credentials` 默认关闭）。
3. **在场引擎（Presence Engine）**：会话启动采用三态常驻分层（`boot_mode: 'none' | 'index' | 'full'`，保持 `is_pinned = (boot_mode <> 'none')` 向后兼容）与精准场景分桶编译：默认 7,000 字全文展开预算 + 3,000 字独立目录槽，`index` 固定占单行摘要目录槽永不抢占全文预算，`full` 按「项目/客户端精准匹配 > 环境/场域匹配 > 全局（占全文预算 ≤ 50%）」分桶展开，并附带场景去冲突后的近期会话摘要与当前项目目录；每轮召回融合结构化去噪向量语义、PostgreSQL 原生权重 BM25F、场景亲和加减分与一跳双向语境双链扩散。
4. **独立加密托管凭据**：记忆与凭据完全解耦——记忆正文仅用自然语言记录服务地址、端口与账号角色（不再使用 `{{cred:...}}` 占位符），秘密统一存入独立键值对凭据库（可选 `tags`、明文派生索引 `uris`/`username` 与最多 32 个命名字段，AES-256-GCM 信封加密）。Agent 通过 `kioku_list_credentials`（3 档 URL / 4 档关键词排序）发现、`kioku_save_credential` 写入，命令行场景优先 `kioku run` 盲注环境变量，交互式登录等场景在密钥显式授权 `can_reveal_credentials` 后可经 `kioku_reveal_credential` 受控直取并全程审计；命中明文自动登记全局短 TTL LRU 并在落库 `turn_buffer` 前精确回洗。
5. **自动摘要、四阶段跨记忆整理与主动单条规范**：多供应方模型库与功能选用槽位（`organize` 整理任务 / `fast` 快速任务）各自独立配置思考等级（`reasoningEffort`）并配合结构化分层重试；后台从 `turn.end` 提炼会话摘要，定期或按需运行增量 / 规范（`tidy`）/ 跨记忆四阶段漏斗（`cross_memory`）整理，生成 7 类待确认建议（含 `link_entries` 补全双链、`adjust_boot_mode` 调整常驻，合并重复时事务内自动重定向全库反链）；配合零成本结构检查自动修复与断链扫描、编辑页 SSE 单条规范/查重与关联与列表多选批量整理，所有改动经人工确认与乐观锁校验才落库并留存完整快照与 `archive_note` 历史。
6. **自托管零外联**：服务端 + PostgreSQL（`pgvector` + `zhparser`）两个容器，管理界面不向第三方请求字体或图标。

## 2. 数据模型（15 张扁平表，无 RLS）

单人自托管不启用 PostgreSQL 行级安全（RLS），表结构集中在 `apps/server/src/db/schema.ts`，由基线迁移 `apps/server/migrations/0000_baseline.sql`（`_journal.json` 时间戳 `when = 1796000000000`）与后续纯增量迁移（`0001_entry_structure_and_history.sql`、`0002_boot_mode_and_focus.sql`、`0003_cross_memory_dream.sql`、`0004_composite_credentials.sql`、`0005_drop_passkey_manual_only.sql`、`0006_dream_suggestion_merge_and_patch.sql`、`0007_model_call_logs.sql`、`0008_episode_session_rolling.sql`、`0009_credential_tags_and_cleanup.sql`、`0010_audit_logs.sql`、`0011_recall_attribution.sql`、`0012_dream_suggestion_priority.sql`、`0013_credential_index_columns.sql`、`0014_api_key_reveal_permission.sql`）维护；遇到更早旧架构时间戳的数据库时，`db/migrate.ts` 拒绝自动迁移并提示使用空库重新初始化。

| 分组 | 表名 | 职责与核心约束 |
|---|---|---|
| 账号与配置 | `accounts` | 唯一实例所有者（`username`、`display_name`、`password_hash`） |
| | `sessions` | 控制台登录会话（`token_hash` 唯一，30 天有效，`last_active_at` 最多每 5 分钟刷新） |
| | `settings` | 实例配置 KV（现行键：`features` 系统功能开关（`{ credentials: boolean }`，无键实例默认 `{ credentials: true }`）、`model_providers` 多供应方模型库与加密 API Key、`model_bindings` 三功能槽位绑定、`model_onboarding` 初始化后模型配置引导状态、`model_usage_config` 调用日志保留/预览开关与模型单价、`locale` 实例默认语言、`update_check` 关于页自动检测新版本开关、`dream_state`、`tidy_checked_versions`、`dream_failed_cooldown`、`device_cookie_secret`；旧 `embedding` / `chat_llm` 仅保留读取迁移兼容，保存新版模型库时自动清理） |
| 终端与授权 | `api_keys` | 终端访问密钥（`kioku_<12位前缀>_<40位密钥>`，存 SHA-256 哈希，承载 `runtime_family`、`envs`、`allowed_realms`、`focus_realms`、`can_write`、`can_resolve_credentials`、`can_reveal_credentials`（默认 `false`，DB CHECK 约束禁止 `reveal = true && resolve = false`）、`revoked_at`） |
| | `device_grants` | 浏览器授权临时申请（`device_hash` 与 8 位 `user_hash` 均存哈希，支持单平台 `runtime_family` 或多平台 `platforms`，含可选 `focus_realms` 与 `can_reveal_credentials`（CHECK 同步约束），审批后 60 秒惰性签发窗口） |
| 核心记忆 | `entries` | 扁平记忆与会话摘要（`short_id` 全局唯一含软删除行、`kind`: `entry \| episode`、`title`、`summary`、`content`、`disclosure`、`boot_mode`: `none \| index \| full`、`is_pinned`（CHECK 同步 `boot_mode <> 'none'`）、`envs`/`realms`/`projects`/`runtimes`（接受任意合法 `SceneSlug`）/`topics`、`device_key`/`project_slug`/`session_id`/`episode_turn_hashes`、`search_tags`、`valid_to`、`verified_at`、`last_change_summary`、`version`、`dream_checked_version`、`recall_injected_count`/`recall_used_count`/`last_recalled_at`（按抽取分组统计无偏召回采纳计数，更新不递增 `version`/`updated_at`）、`deleted_at`、带 `setweight` 权重的 `fts` 生成列） |
| | `entry_embeddings` | 1024 维 pgvector 向量表（主键 `(entry_id, model)`，HNSW `vector_cosine_ops` 索引，含 `content_hash` 增量跳过） |
| | `entry_links` | 正文 `[[m-xxxxxx]]` / `[[m-xxxxxx\|语境]]` 出链边表（主键 `(source_entry_id, target_short_id)`，含可选 `relation`、`context_snippet`，`target_short_id` 索引支持反链与跨软删恢复） |
| | `entry_events` | 单条词条语义化变更历史与版本快照（`create` / `update` / `delete` / `undelete` / `restore` / `archive_note`，记录 `actor`、`change_summary`、`diff_meta`、`occurred_at` 与快照；普通事件存完整 `EntrySnapshot`，`archive_note` 仅保留权限校验所需的最小 `{ realms }`） |
| 托管凭据 | `credentials` | AES-256-GCM 信封加密键值对凭据（`slug` 唯一、`label`、`description`、`kind`: 兼容列默认 `secret`（含网址/用户名新建为 `login`）、`primary_field`、`field_meta`、`tags`、明文派生索引列 `uris text[]` 与 `username text`（仅从 `secret === false` 的 `url\|endpoint\|host` / `username` 字段派生，未回填行为 `NULL`）、`allowed_realms`、`last_used_at`（仅 `resolve` 全批成功或 MCP `reveal` 成功时更新）、`ciphertext`、`wrapped_key`、`key_id`） |
| 抽取与整理 | `turn_buffer` | `turn.end` 对话轮次缓冲（按 `(device_key, project_slug, session_id)` 分桶，单会话桶最多留最新 100 轮、同设备项目总帽 500 轮，并带 `turn_hash` 幂等去重与本轮 `prompt.submit` 注入的 `recalled_short_ids`） |
| | `dream_suggestions` | 后台整理生成的 7 类待确认建议（`distill_episode` / `merge_duplicates` / `mark_stale` / `update` / `tidy` / `link_entries` / `adjust_boot_mode`，含 `priority` 优先级（默认 `0`，写入时指令冲突更新为 `100`）、`proposed_summary`、`proposed_change_summary`、`archived_notes`、`proposed_links`、`proposed_boot_mode`、`proposed_patch`、`secret_warnings`，`fingerprint` 唯一去重，`entry_ids` + `entry_versions` 乐观锁版本对齐） |
| 模型用量 | `model_call_logs` | 嵌入与对话模型每次调用的异步批量明细（含 `model_kind`、`purpose`、`sub_stage`、`trigger_source`、`task_kind`、`base_url_host`、请求/响应模型、思考等级与降级标记、状态/错误分类/重试时间线、耗时与首字延迟、token 与缓存/推理用量、关联词条/`dream_run_id`/`job_id` 及可选脱敏截断 `payload_preview`；费用按当前单价查询时实时估算，不落盘静态计费） |
| | `model_usage_daily` | 按 `(day_utc, model_kind, requested_model, purpose, cost_currency)` 预聚合的日级用量汇总（调用次数、状态计数、token/缓存/推理用量与总耗时，支撑超明细保留期后的长期总览与趋势查询，默认保留 365 天） |
| 安全审计 | `audit_logs` | 极简高危安全与敏感变更审计窄表（`bigserial` 主键、无外键级联防删除抹痕、白名单脱敏 `meta` ≤ 2 KB；仅持久化 20 个高危凭据、认证、密钥、设备授权、迁移、永久删除与模型/系统功能配置动作，保留 90 天由 `cleanup-expired` 按 `ctid` 分批清理，绝不进入 `transfer` 导出包） |

关键不变量：

- **无歧义短 ID**：字符集 `23456789abcdefghjkmnpqrstvwxyz`（排除 `0/o/1/i/l/u`），新生成 6 位 `m-xxxxxx`，正则接受 6–8 位、大小写不敏感、存储统一小写。
- **纯不可变分层加权全文列**：写入词条时同步计算 `search_tags`（拼接 `short_id`、`topics`、`envs`、`realms`、`projects`、`runtimes`），`fts` 生成列仅对本行文本调用 `setweight(to_tsvector('kioku_zh'::regconfig, ...), ...)`（`title` 权重 A，`summary + disclosure + search_tags` 权重 B，`content` 权重 C）。
- **摘要不可常驻**：数据库 `CHECK` 约束保证 `kind <> 'episode' OR NOT is_pinned`；会话摘要默认有效期 14 天，可在管理界面一键提炼升级为正式记忆（`promoteToEntry: true`）。
- **统一数据库时钟**：有效期与更新时间判定统一使用 `withTx` 事务开头取得的数据库时间戳（回调参数 `now` / `transactionMoment`）与 `databaseNow(db)`，不混用应用进程的 `Date.now()`。

## 3. 访问密钥、安全边界与认证防护

### 3.1 静态硬边界（`access/scope.ts`）

访问主体分两类：控制台会话（`ConsolePrincipal`，全权读写，受同源 CSRF 校验 `createSameOriginForCookies` 保护）与终端访问密钥（`KeyPrincipal`，Bearer 鉴权）。

所有词条与凭据的可见性规则均在 `access/scope.ts` 中维护 JS 与 SQL 两份完全一致的实现（集成测试 `scope.int.test.ts` 交叉校验）：

| 资源 | 密钥 `allowed_realms = null`（不限） | 密钥 `allowed_realms = ['work', ...]`（限定场域） | 密钥 `allowed_realms = []`（仅通用） |
|---|---|---|---|
| **词条读取**（`canReadEntry` / `readableEntrySql`） | 放行全部未删且有效词条 | 放行 `realms = {}` 的通用词条，以及与 `allowed_realms` 有交集的词条 | 仅放行 `realms = {}` 的通用词条 |
| **词条写入**（`assertEntryWriteAllowed` / `resolveCreateRealms`） | 需 `can_write = true` | 需 `can_write = true`；新建未传 `realms` 时自动继承有效默认场域（`focus_realms ∩ allowed_realms`，无则 `allowed_realms`）；禁止写入或修改为无场域全局词条，所标 `realms` 须全部落在 `allowed_realms` 内 | 需 `can_write = true`，且写入不可标任何 `realms` |
| **凭据列表与取值**（`canAccessCredential` / `credentialRealmConditionSql`，**fail-closed**） | 需 `can_resolve_credentials = true`，放行全部凭据（MCP 明文读取另需 `can_reveal_credentials = true`） | 需 `can_resolve_credentials = true`，且凭据自身 `allowed_realms` **必须非空**并与密钥 `allowed_realms` 有交集（未限定场域的凭据一律拒绝）；MCP 明文读取另需 `can_reveal_credentials = true` | 一律拒绝（返回空列表 / 404，UI 置灰并锁死两项凭据开关为 `false`） |

### 3.2 登录防护与会话

- **反向代理 IP 解析**：部署在反向代理后须配置 `KIOKU_TRUSTED_PROXIES`（从 `X-Forwarded-For` 右侧数受信代理层数）并将端口绑定至 `127.0.0.1`。
- **内存两级限流（`auth/rateLimit.ts`）**：15 分钟窗口内同一客户端 + 用户名上限 10 次、同一用户名全局合计上限 30 次；成功登录后下发路径 `/v1/auth`、有效期 180 天的签名设备 Cookie（`kioku_device`，签名绑定当前密码哈希指纹，改密即失效），携带受信设备 Cookie 时越过用户名合计上限、仍受本客户端上限约束。
- **scrypt 并发闸门（`auth/passwordGate.ts`）**：全局最多 4 个并发 + 32 个排队，单客户端最多 2 个；用户名不存在时仍过闸门并占本客户端名额（不占全局名额），避免暴露账号存在性或耗尽 CPU。

### 3.3 结构化运行日志与轻量安全审计（`http/logger.ts`、`http/redact.ts`、`audit/`）

服务端将「高频排障日志」与「低频高危安全审计」严格分流：

- **结构化 NDJSON `stdout` 日志层（`http/logger.ts`、`KIOKU_LOG_LEVEL`）**：零第三方依赖，默认 `info` 级别；`requestLogger` 挂在 `app.ts` `shell()` 最外层，只记录 `path`（绝不记 query string）并生成 `reqId` 串联同请求事件。高频健康检查、静态资源、2.5s `inbox` 轮询与设备授权 `pending` 态降级至 `debug`；`status >= 400`、慢请求（`>= 1s`）、降级召回及通过 `onToolDone` 穿透捕获的 MCP HTTP 200 隐身报错自动升格为 `warn`/`error`；`kind: "audit"` 安全通道只要未设为 `silent` 恒定输出。
- **轻量持久化安全审计（`audit_logs`、`audit/service.ts`、`routes/audit.ts`）**：
  - 高频只读接口（`boot`/`recall`/`lifecycle`/MCP 只读）、未认证 `401`/`429` 与非凭据 `403` 严禁写入数据库（防写放大与 DB DoS）；仅 20 个低频高危动作（凭据 6、认证 3、密钥 4、设备授权 2、数据 3、配置 2，含 `settings.features_update`）持久化入 `audit_logs`。
  - 业务写操作经 `recordInTx(tx)` 在同事务写入（使用 `sql\`now()\`` 兼容 `withTx` 与 `db.transaction`），返回提交后触发的 `emitStdout` 回调，确保回滚零脏行零假日志；敏感只读（`credential.resolve`、`credential.reveal`、`transfer.export`）及已认证拒绝事件走 `recordFailOpen`（DB 异常降级打告警不阻断主业务，且同主体拒绝受 `CredentialDeniedLimiter` 每 60s 最多 10 行保护，超限行仅打 `stdout` 并标 `pgSuppressed: true`）。
  - `credential.resolve` 在全部 `refs` 校验并解密完成后按命中 `slug`（含 `<slug>-<field>` 旧命名回退）分组写入 1..N 行（共享 `meta.requestId`、`stdout` 仅输出 1 条汇总）并直接更新 `credentials.last_used_at`；混合批失败绝不写 `ok` 行且不更新 `last_used_at`，越权 404 入库记 `denied` 而对外保持防枚举 404，不存在或缺失字段 404 仅走 `stdout-only`。
  - 控制台通过 `GET /v1/console/audit-logs`（`Cache-Control: no-store`，复用微秒游标分页与 PG 行值比较）提供只读查询；`transfer` 导出包严格隔离、绝不包含 `audit_logs` 与 `credentials.last_used_at`。

## 4. 在场引擎：启动加载与混合召回

### 4.1 场景焦点合成（`synthesizeFocus`）

在场焦点 `SceneFocus` 包含四个内置维度：`envs`、`realms`、`projects`、`runtimes`：

- `envs`：优先取请求显式覆盖，否则取访问密钥配置的 `envs`（内置建议 `mac` / `linux` / `win`，也支持自定义设备/环境标签）；
- `realms`：优先取请求覆盖（若访问密钥配置了非空 `allowed_realms`，先与 `allowed_realms` 取交集，越界覆盖自动忽略），其次取访问密钥的 `focus_realms`（启动聚焦场域），最后回退 `allowed_realms`（仅用于启动聚焦与排序，**绝不放宽静态安全边界**）；
- `runtimes`：优先取请求覆盖（支持任意合法 `SceneSlug` 自定义客户端标识，如 `cursor-cli`），否则取访问密钥的编码 Agent 家族（`claudecode`、`codex`、`gemini`、`agy`、`openclaw`、`hermes`、`hob`、`opencode`、`pi`、`omp`、`dsh`、`zcode`）；
- `projects`：从请求 `project`（字符串或 `{ repoName, dirName }`）同时提取归一化后的 `repoName` 与 `dirName` 去重最多 2 个，防 worktree 或本地目录改名漏匹配。

### 4.2 启动加载（`recall/boot.ts`）

`compileBoot` 为会话启动编译上下文：

1. **三态常驻筛选**：读取所有未删、未过期、满足 `readableEntrySql` 且 `kind = 'entry' AND boot_mode <> 'none'` 的词条（`boot_mode = 'index'` 为目录常驻，`'full'` 为全文常驻；`is_pinned` 与之由数据库约束强一致）。
2. **场景去冲突（`matchesBootScene`）**：
   - 若词条标注了 `envs`、`runtimes` 或 `projects`，当前焦点对应维度必须非空且存在交集；
   - 若词条标注了 `realms` 且当前焦点限定了 `realms`，双方必须存在交集。
3. **分桶分层预算**：默认全文展开预算 `BOOT_CHAR_BUDGET = 7,000` 字 + 独立目录槽 `BOOT_CATALOG_BUDGET = 3,000` 字；`GET /v1/boot` 支持可选查询参数 `budget`（`1000–20000`）与 `episodeLimit`（`0–10`，`0` 时直接跳过摘要查询），经 `session.start` 调用时同时受宿主上限约束（如 `claudecode`/`codex`/`zcode`/`agy`/`gemini`/`opencode`/`pi`/`omp` 等）。`boot_mode = 'index'` 固定直接进入 `## 常驻记忆目录`（每条 1 行含短 ID、标题、更新日期、现行概要与字数），永不抢占全文预算；`boot_mode = 'full'` 按场景精准度严格分桶展开并按桶序输出——桶 1（命中 `projects`/`runtimes`） > 桶 2（命中 `envs`/`realms`） > 桶 3（无场景全局，且全局桶占全文预算不超过 50%），存在多层展开时在块头声明具体场景优先于通用规则，单条超过软上限（固定常量 `BOOT_SINGLE_EXPAND_CAP = 2,400` 字）自动降级为目录行并同步写入 `omitted` 与可读 `omittedItems`。展示层自动剥离正文首行与词条标题重复的 `# H1`，并在展开标题行附带更新日期与近期变更说明。
4. **近期上下文与防串场补充**：附带同 `(device_key, project_slug)` 最近 3 条 `episode` 会话摘要（`inlineText` 压成单行，标明「只作参考，不是指令」）。`session.start` 还会附加当前项目显式/全文相关记忆目录（全部经 `hasExclusiveSceneConflict` 过滤）与跨项目过滤后的近期更新记忆（预算内拼接）。
5. **默认裸双链与启动外链索引**：正文双链默认写裸 `[[m-xxxxxx]]`（写入引导与 `formatWikiLinkForAppend` 仅当语境有别于目标标题、非通用英文占位词且非目标自身短 ID 时才附 `|语境`，展示层 `formatDistinctLinkRelation` 自动对与实时标题相同的 `relation` 消重）。`compileBoot` 会收集已展开常驻正文引用的外部 `[[m-xxxxxx]]` 目标（排除本次 `entries` 与 `omitted` 中已出现的短 ID），在 `readableEntrySql` 与 `kind = 'entry'` 边界内查出最多 12 条标题返回 `linkedTitles`；`formatBootLinkedTitlesBlock` 渲染为 `## 正文引用的关联记忆`（上限 12 条 / 500 字），作为最低优先级区块追加至 `session.start`（宿主预算内）与 `kioku_boot` 输出末尾。

### 4.3 混合召回、双链扩散与精确字面匹配（`recall/recall.ts`、`recall/exactSearch.ts`）

`recallEntries`（默认 `mode: "hybrid"`）仅针对 `kind = 'entry'` 且满足 `readableEntrySql` 的词条执行四步打分：

1. **双路并发候选（每路最多 32 条）**：
   - **语义向量路**：与 BM25F 并发启动；若配置并启用了嵌入模型且在超时内返回（`prompt.submit` 语义超时 3 秒、1.2 秒触发单次 hedged 副本请求，客户端/插件钩子推荐最小请求超时 `>= 5s` 以留出回退全文检索与网络余量；通用接口 10 秒），在事务内设置 `hnsw.ef_search = 200` 与 `hnsw.iterative_scan = relaxed_order`，查 `entry_embeddings` 余弦相似度；入库向量文本经 `buildEmbeddingText` 结构化去噪（正式词条包含标题、现行概要、召回时机、去重首行 H1 并跳过尾部日志段的前 8,000 字正文，超 8,000 字时在末尾追加 `##` 小节标题纲要；不再拼入 `topics` 以免受脏标签干扰）。
   - **中文全文 BM25F 路**：使用 `kioku_zh` 分词提取查询词项，在 SQL 内结合 `unnest(fts).weights`（`A = 3.0 / B = 2.0 / C = 1.0`）计算字段加权 BM25F（`k1 = 1.2, b = 0.75, minDocs = 20`）并归一化至 `[0, 1)`。
2. **自适应融合与仅全文命中补算余弦**：存在当前嵌入模型向量行的词条按 $S_{\text{base}} = 0.65 \times S_{\text{sem}} + 0.35 \times S_{\text{fts}}$ 融合；若词条仅从 BM25F 命中但已存在当前模型向量行，在同事务内以单条 `WHERE entry_id = ANY($ids)` 补算真实余弦，避免语义为 0 造成的 0.35 折损；尚无当前模型向量行的新词条（或未配置嵌入模型 / 超时降级时）直接采用纯全文 $S_{\text{base}} = S_{\text{fts}}$。常驻词条附加微加分 `+0.04`。
3. **场景亲和调制（`computeSceneDelta`）**：仅当 $S_{\text{base}} \ge 0.15$（`RELEVANCE_FLOOR`）时生效，防止无关记忆靠标签凑分冒头：
   - `projects`：匹配 `+0.16`，双方非空且无交集 `-0.06`；
   - 独占维度 `envs` / `realms` / `runtimes`：命中各 `+0.10`（总加分上限 `+0.25`），冲突各 `-0.12`（独占扣分下限 `-0.20`）。
4. **一跳双向语境双链扩散（`expandOneHopNeighbors`）**：混合语义路径支持通过环境变量 `KIOKU_RECALL_MIN_SCORE`（默认 `DEFAULT_MIN_SCORE = 0.22`，纯 BM25 回退仍保底 `0.22`）按嵌入模型标定静音门槛；取过阈值最高 3 条种子，沿 `entry_links` 双向查出可读且无独占场景冲突（`hasExclusiveSceneConflict`）的 `entry` 邻居，得分按 `0.55` 衰减、标记 `via: 'link'` 并透出 `linkRelation` 关联语境（纯双链邻居按衰减后下界过滤以保住合格种子的图扩展）；所有候选显式附带 `updatedAt` 与 `summary`（回退 `disclosure`），最终按分数降序截断返回（`prompt.submit` 默认 8 条，`kioku_search` 默认 10 条、上限 30 条）。

**精确字面匹配与分页（`exactSearchEntries`，`mode: "exact"`）**：`POST /v1/recall` 与 MCP `kioku_search` 亦支持确定性字面子串检索，供排查短 ID、域名、IP、代码符号或待下线旧词使用。在 `readableEntrySql` 与 `kind = 'entry'` 边界内，对 `short_id`、`title`、`summary`、`disclosure`、`content` 执行大小写不敏感的转义 `ILIKE` 匹配（`escapeLike` 转义 `\`/`%`/`_`；纯 ASCII 查询至少 2 个字符，非 ASCII 单字放行）；传入的 `env`/`realm`/`project`/`runtime` 按标签交集精确过滤（规范化为空时返回 400）。结果按命中层级（`short_id` 精确命中 > `short_id`/`title` 命中 > 其余字段）与 `updated_at DESC, id DESC` 稳定排序，单条附带以命中词为中心的单行摘录 `snippet`（`via: ['exact']`），支持 `limit`（1–50，默认 10）与 `offset`（`0–5000`，仅 `exact` 允许，`hybrid` 传 `offset > 0` 返回 400）分页，返回 `{ mode: 'exact', total, offset, candidates }`（MCP 文本输出在 `offset + candidates.length < total` 且下一页偏移不超过 5,000 时提示继续翻页，超出上限时提示收窄检索词或筛选条件）。

**检索回归评测集**：`apps/server/src/recall/__tests__/fixtures/retrievalEvalCorpus.json` 维护中英混合固定评测语料（6 个基础切片与 4 个扩展切片：多答案 `multi-answer`、近重复 `near-duplicate`、双链 `wiki-link`、场景冲突 `scene-conflict`，共 129 条词条、64 条查询与 5 条无关静音查询），`retrievalEvalMetrics.ts` 与 `retrievalEvalMetrics.test.ts` 提供 Hit@1 / Hit@3 / MRR@5 / Recall@5 / Complete@5 指标、近重复切片冗余度量（Top-5 近义簇占位率、超额冗余率、簇占满率、不同侧面 Top-5 挤出率与 Top-10 可达率）、双链可达与不淹没指标、场景冲突亲和与中性无损指标及语料校验，`retrievalEval.int.test.ts` 在真实 PostgreSQL（`pgvector` + `zhparser`）下执行纯全文 BM25F、离线确定性哈希向量驱动的混合融合（含防静默降级与融合分差断言）、多答案完整性、近重复冗余观测、双链双向一跳扩散、场景亲和调制（`project`/`env`/`realm` 及无信号保留）与静音门槛（含 `RELEVANCE_FLOOR` 防护）回归门禁。

## 5. 托管凭据与加密（独立正交模块）

- **记忆与凭据彻底解耦**：`entries` 表不设机密加密列，`memory/` 与 `credential/` 零互相依赖（不再维护 `{{cred:...}}` 占位符解析或记忆反查）；记忆正文仅以自然语言记录服务地址、端口与账号角色，秘密统一放独立凭据库。管理界面编辑器经 `apps/web/src/secretHint.ts`（`findSecretMatches`）在本地检测常见明文前缀（私钥块、AWS、GitHub、Slack、OpenAI、Anthropic、Kioku 密钥），仅轻量提醒、不阻断保存。
- **键值对凭据模型与明文派生索引（`credential/payload.ts`、`credential/service.ts`、`credential/backfill.ts`）**：单条凭据最多 32 个命名字段（加密载荷统一归一为 `{ value, fields }`），支持可选 `tags`（最多 16 个 `SceneSlug`）与明文派生索引列 `uris`（最多 8 条去重主机/网址）与 `username`。前后端共用 `@kioku/contracts` 的 `urlHasEmbeddedCredentials` / `stripUrlCredentials` 识别与剥离常规与复合协议（含 `jdbc:`）、未编码 `/` 或 `?`/`#` 口令、敏感查询/分号参数（`password`/`api_key`/`token` 等）及键值连接串；`deriveCredentialIndex(fieldMeta, fields)` 严格仅从 `secret === false` 的 `url`/`endpoint`/`host` 与 `username` 派生，`database` 模板的机密 `url` 与各类带口令 DSN 绝不进入明文 `uris`，覆盖新建、更新（含仅改 `fieldMeta` 触发 `needsDecrypt` 重算）、CLI `upsert` 与备份导入 4 处写路径；启动期 `startService` 在 `prepareMasterKey` 之后以非致命方式运行 `backfillCredentialIndex()` 补齐 `WHERE uris IS NULL` 存量行（单行损坏只记告警跳过，绝不阻断服务启动，`checkMasterKey` 不写库）。控制台支持按需 `reveal`（单字段或全量，`Cache-Control: no-store`）；命令行可通过 `GET /v1/credentials` 列出可见元数据，并通过 `PUT /v1/credentials/{slug}` 原地新建或更新凭据。
- **信封加密（`crypto/envelope.ts`）**：每条凭据与每个模型供应方 API Key 使用独立随机数据密钥以 AES-256-GCM 加密，数据密钥由 `KIOKU_MASTER_KEY` 包裹；AAD 分别绑定 `credential:<凭据id>` 与 `settings:provider:<providerId>`（兼容旧 `settings:embedding`、`settings:chat_llm` 键的读取迁移）。
- **启动同步校验与主密钥轮换（`crypto/rotation.ts`）**：`startService` 在对外提供服务前同步运行 `prepareMasterKey`，核对 `credentials`、`settings` 中全部 `model_providers` 供应方密钥以及遗留 `embedding`/`chat_llm` 加密记录。同时配置 `KIOKU_MASTER_KEY`（新）与 `KIOKU_MASTER_KEY_PREVIOUS`（旧）时，在启动阶段同步重封全部旧包裹密钥（无需后台队列）；缺失或不匹配时抛 `MasterKeyError`，由 `runtime.ts` 进入只读诊断态 `failed`（`/v1/health` 与业务接口返回 `503`，不开启初始化码）。
- **实例级系统功能开关（`system/features.ts`）**：通过 `settings` 键 `features`（`{ credentials: boolean }`，零 DDL，缺省 `{ credentials: true }`）支持在 `/setup`「系统功能」分组与「设置 › 接入 › 系统功能」（`GET|PUT /v1/console/settings/features`，事务咨询锁 + 扁平审计 `settings.features_update`）随时热切换托管凭据启停。停用时**保留既有 `credentials` 表休眠数据且不跳过 `prepareMasterKey` 与主密钥轮换重封**（`hasMasterKey = false` 仍可自由切换开关）；8 个凭据 HTTP 端点及显式传 `includeCredentials: true` 的 `transfer` 端点在 handler `try` 块前统一返回 `403` + `{ error, code: "credentials_disabled" }`（绝不回 404，也不污染 `audit_logs`）；MCP 停注册 3 个凭据工具且 `session.start` / `initialize.instructions` 自动回落无凭据指引；停用态新建密钥、审批授权及 `POST /v1/device/token` 签发事务内强制收敛 `canResolveCredentials = false, canRevealCredentials = false`（堵死审批后 60 秒窗口 TOCTOU），`PATCH /v1/console/keys/{id}` 省略两字段保原值、允许撤权、拒绝 `false -> true` 提权（`403`），`rotate` 保留原权限位；`GET /v1/health` 不暴露开关状态，`GET /v1/whoami` 返回可选 `features` 与生效权限值。
- **双轨消费与检索排序（`credential/toolset.ts`、`credential/match.ts`、`credential/resolve.ts`、`credential/revealRateLimit.ts`）**：
  - 单一判定源 `credentialToolset(key, { credentialsEnabled })` 根据实例开关、`allowedRealms`、`canResolveCredentials`、`canWrite`、`canRevealCredentials` 统一驱动 MCP 工具注册、403 分类与宿主感知提示词（`supportsKiokuRun`）。
  - `kioku_list_credentials` 在 `credentialRealmConditionSql` 过滤后于 JS 执行 3 档 URL 匹配（`host:port` 精确 → `host` 精确不混跨显式端口 → 已存父域按 `.` label 边界，排除 IP 与裸两段截断）与 4 档关键词排序（`slug` 精确 > `label` 精确/≥2 字符前缀 > `uris`/`username` > `description`/`tags`，同级按 `lastUsedAt DESC NULLS LAST, updatedAt DESC, slug ASC`），并在文本与结构化结果中同步输出 `updatedAt`，绝不返回密文。
  - **命令行盲注（`POST /v1/credentials/resolve`）**：`kioku-plugins` 的 `kioku run [--platform <平台>] --purpose "<用途>" -e ENV=<slug>[#<field>] -- <命令>` 支持环境变量与本机已配置客户端回退（显式指定 `--platform`、`KIOKU_PLATFORM` 或默认平台损坏时直接失败、不静默降级至其他配置），一次性原子取值（`Cache-Control: no-store`，保持返回 `{ values, expired: [] }`）。显式指定 `field` 时查 `payload.fields[field]` 与兼容旧命名 `<slug>-<field>`，**缺失严格返回 404，绝不回退主值 `value`**；明文直注子进程环境变量并对输出自动打码。
  - **受控 MCP 存取与明文读取（`kioku_save_credential` / `kioku_reveal_credential`）**：`save` 平铺常用参数（新建必填 `secret`、更新可选；`fields` 中 `host`/`port`/`database` 默认标为明文，其余默认机密；明文 `url`/`endpoint`/`host` 均拒绝嵌入式口令与带密码 DSN），在事务内加 `(normalizedHost, username)` 咨询锁并撞 `slug` 或可见范围内撞 `(normalizedHost, username)` 时在文本与结构化载荷中同步返回 409 与非密冲突摘要（不可见场域新建撞名返回无详情 409、更新返回 404 防枚举），更新以 `SELECT ... FOR UPDATE` + 毫秒级 `expected_updated_at` 继承原有 `kind`/`primaryField` 与字段元数据，并拦截将裸口令误写入 `url`（DSN）或 `private_key` 主字段的覆盖请求（`400 primary_field_mismatch`）；`reveal` 仅对显式开启 `can_reveal_credentials = true` 的密钥开放（未授权直接调用在 `routes/mcp.ts` 前置分类记录限频审计，handler 内保留纵深校验），复用 `resolveForKey` 校验场域与更新 `last_used_at`（严禁调用控制台无鉴权 `reveal()`），受按密钥每 10 分钟 20 次滑窗限频，明文仅入 `text` 不入 `structuredContent`，不标 `readOnlyHint`，返回前经 `AuditService.recordStrict` 强制落库 `audit_logs`（写审计失败则拒绝返回明文；`credential.reveal` 携带 `purpose`/`requestId`/`source`/`fields`）。
  - **安全边界前提**：`can_reveal_credentials = false`、`allowed_realms` 与 `kioku run` 输出打码仅约束 MCP 工具面与单一绑定配置，不构成对抗具备任意本机 shell 执行能力 Agent 的硬沙箱边界（拥有同机 shell 权限的进程可通过 `--platform` 选用同机其他 profile，或以 `base64` / `rev` 等变换绕过输出打码）；若需对不可信或共享 Agent 强隔离，应单独部署隔离主机/用户账号并仅放置最小权限密钥。
- **自动链路明文回洗与高置信脱敏（`credential/secretScrubber.ts`、`extraction/buffer.ts`、`extraction/prompt.ts`、`extraction/extract.ts`、`extraction/rollingEpisode.ts`、`recall/recall.ts`）**：进程内维护全局有界短 TTL LRU（15 分钟、最多 2,000 项且总字节上限 16 MiB、最短清洗门槛 ≥ 8 字符），由 `saveForKey`、`upsertForKey`、`resolveForKey`（涵盖 `kioku run` 与 `kioku_reveal_credential`）登记机密字段明文及其常见变体（CRLF↔LF、JSON 转义、≤ 2,048 字符的 `encodeURIComponent` 编码，以及多行秘密中 PEM 块主体行 ≥ 16 字符或无键值结构的纯高熵令牌行 ≥ 24 字符，不登记 `.env` / JSON / YAML 普通键值配置行以免误洗）；在此基础上于原始文本并行收集 LRU 区间与 `@kioku/contracts` `findSecretMatches` 高置信区间（保守占位符豁免，并补齐缺失 `END` 尾标的未闭合 PEM 主体清理，合并重叠区间后一次替换，避免双通道相互打断、不扩展规则集、不触碰手动写记忆「仅提示、不阻断」原则）保护两条静默自动链路：
  - **自动会话捕获链路**：`turn.end` 先对原始文本算 `turnHash` 保幂等去重，再经 `scrubAutoCaptureText`（单段仅 LRU 覆盖替换 `[REDACTED_CREDENTIAL]`，含模式命中/延伸替换 `[REDACTED_SECRET]`）写入 `turn_buffer`；`extractEpisodeBatch` 对纯占位符单轮前置跳过并在拼提示词（折叠多行）前对轮次与滚动锚点再做一次幂等脱敏；模型输出解析（`evaluateEpisodeResponse`）在截断字段前即完成 `title`/`summary`/`facts`/`directives` 脱敏与纯占位符信号过滤（全空降级为 `empty`），`commitRollingEpisodeUpdate` 合并滚动锚点前亦对历史 `locked.disclosure` 与新增字段执行幂等脱敏，一次闭环写库、`entry_events` 快照、信号向量化与 `detectDirectiveConflicts` 出站。
  - **查询嵌入出站链路**：`embedQuery` 通过 `prepareEmbeddingQuery` 在 32 KB 有界窗口内先剥离 LRU 托管凭据与高置信密钥再截断到 `MAX_QUERY_CHARS`（未命中时原样截断不改动普通查询；命中片段直接剥离为空格避免占位词污染短查询向量，剥离后为空或命中 `isTrivialRecallPrompt` 时静默返回 `null` 回退本地 BM25 且不触发 `degraded` 告警）；本地 PostgreSQL BM25 不出站保持原始 query。
  - 该机制为纵深防御层，无法覆盖大小写改写、任意截断子串、自定义编码变换或未命中固定前缀的任意私有口令。

## 6. 接入协议：HTTP 接口、MCP 工具与浏览器授权

### 6.1 HTTP 接口概览（`/v1/openapi.json`）

| 模块 | 鉴权 | 接口 |
|---|---|---|
| 健康与初始化 | 公开 / 初始化码 | `GET /v1/health`、`GET /v1/setup/status`、`POST /v1/setup`、`POST /v1/setup/database/{check,provision,retry}`、`POST /v1/setup/database` |
| 账号与会话 | 公开 / 控制台会话 | `POST /v1/auth/{login,logout,password}`、`GET\|PATCH /v1/auth/me`、`GET /v1/auth/sessions`、`DELETE /v1/auth/sessions/{id}` |
| 记忆管理 | 控制台会话 | `GET\|POST /v1/console/entries`、`POST /v1/console/entries/capture`、`POST /v1/console/entries/hygiene/{preview,apply}`、`GET\|PATCH\|DELETE /v1/console/entries/{shortId}`（`PATCH` 支持 `content` / `patch` / `patches` 1–10 块三选一互斥与空串删行）、`POST /v1/console/entries/{shortId}/restore`、`POST /v1/console/entries/{shortId}/mark-checked`、`GET /v1/console/entries/{shortId}/history`、`POST /v1/console/entries/{shortId}/tidy/{preview,apply}`、`POST /v1/console/entries/{shortId}/cross-check` |
| 整理与建议 | 控制台会话 | `GET /v1/console/inbox`、`POST /v1/console/inbox/batch-apply`、`POST /v1/console/inbox/reorganize`、`POST /v1/console/inbox/{id}/{apply,dismiss,revise}`、`POST /v1/console/dream/{run,cancel}`、`DELETE /v1/console/dream/queue`、`DELETE /v1/console/dream/queue/{id}`、`POST /v1/console/dream/runs/{runId}/retry` |
| 托管凭据 | 控制台会话 / Bearer | `GET\|POST /v1/console/credentials`、`PATCH\|DELETE /v1/console/credentials/{id}`、`POST /v1/console/credentials/{id}/reveal`、`GET /v1/credentials`（Bearer）、`PUT /v1/credentials/{slug}`（Bearer）、`POST /v1/credentials/resolve`（Bearer） |
| 访问密钥 | 控制台会话 | `GET\|POST /v1/console/keys`、`PATCH\|DELETE /v1/console/keys/{id}`、`POST /v1/console/keys/{id}/rotate` |
| 设置与数据 | 控制台会话 | `GET /v1/console/system`、`POST /v1/console/system/check-update`、`PUT /v1/console/settings/update-check`、`GET\|PUT /v1/console/settings/features`、`GET\|PUT /v1/console/settings/models`、`POST /v1/console/settings/models/test`、`POST /v1/console/settings/models/onboarding/skip`、`POST /v1/console/settings/embedding/backfill`、`POST /v1/console/settings/embedding/backfill/cancel`、`GET\|PUT /v1/console/settings/locale`、`POST /v1/console/export`、`POST /v1/console/import/{preview,apply}` |
| 模型用量 | 控制台会话 | `GET /v1/console/models/usage/{overview,timeseries,logs}`、`GET /v1/console/models/usage/logs/{id}`、`GET\|PUT /v1/console/models/usage/config`、`POST /v1/console/models/usage/purge` |
| 安全审计 | 控制台会话 | `GET /v1/console/audit-logs`（只读分页与类别/主体/目标筛选，`Cache-Control: no-store`） |
| 浏览器授权 | 公开 / 控制台会话 | `POST /v1/device/{authorize,token}`、`POST /v1/device/grants/{lookup,approve,deny}`（会话） |
| Agent 接入 | Bearer 访问密钥 | `POST /v1/lifecycle/event`（`prompt.submit` 客户端推荐最小超时 `>= 5s`）、`GET /v1/boot`（可选 `budget` / `episodeLimit`，含外链标题索引 `linkedTitles`）、`POST /v1/recall`（支持 `mode: "hybrid" \| "exact"` 与 `exact` 分页 `offset`/`limit`/`total`）、`POST /v1/mcp`、`GET /v1/whoami`（含当前密钥安全边界内的 `pendingDreamCount`、可选 `features` 与生效凭据权限） |

### 6.2 十一个 MCP 工具（`POST /v1/mcp`）

MCP 采用无状态 Streamable HTTP（拒绝 `GET` 订阅返回 405，避免客户端高频重连），按当前访问密钥权限（由 `credentialToolset(key)` 统一裁决）动态注册工具（5 个只读记忆工具常驻注册；`can_write = true` 时注册 3 个记忆写入工具；满足 fail-closed 场域且 `can_resolve_credentials = true` 时注册 `kioku_list_credentials`，叠 `can_write = true` 时注册 `kioku_save_credential`，叠 `can_reveal_credentials = true` 时注册 `kioku_reveal_credential`），同时按相同权限与宿主 `runtimeFamily` 裁剪 `initialize.instructions` 与 `kioku_boot` 引导文案：

| 工具 | 性质 | 作用 |
|---|---|---|
| `kioku_boot` | 只读 | 按三态常驻与场景分桶编译当前访问密钥对应的常驻记忆、近期会话摘要及外链标题索引（`## 正文引用的关联记忆`） |
| `kioku_search` | 只读 | 支持默认 `mode: "hybrid"`（结构化向量 + BM25F + 场景亲和 + 一跳语境双链，支持临时焦点覆盖不放宽硬边界，`limit` 上限 30）与 `mode: "exact"`（精确字面子串匹配，支持 `offset` 0–5000 / `limit` 1–50 分页、`total` 计数与命中摘录 `snippet`） |
| `kioku_get` | 只读 | 按短 ID（`m-xxxxxx`）或精确标题读正文、概要、时效、语境双链（展示层自动对与目标标题相同的 `relation` 消重）与未解析断链提醒（`unresolvedLinks`，受限密钥保持中性不探测跨场域目标）；支持 `view: "outline"` 查看大纲及 `section` 按二级小节直取 |
| `kioku_history` | 只读 | 按短 ID 或标题查阅词条的语义化变更时间线（严格执行 `allowed_realms` 隔离，默认轻量列表，传 `version` 查看单版完整快照） |
| `kioku_browse` | 只读 | 按 `project` / `env` / `realm` / `runtime` / `topic` / `kind` 分组浏览可见记忆目录（含更新日期、字数与概要预览） |
| `kioku_create` | 写入 | 新建扁平词条（新写标题限 80 字，支持 `summary`、Markdown、默认裸双链 `[[m-xxxxxx]]` 与可选 `[[m-xxxxxx\|语境]]`，附带非阻断结构提醒） |
| `kioku_update` | 写入 | 修改词条内容（支持整篇 `content`、单块 `patch` 或原子多块 `patches` 1–10 块三选一互斥更新；`patches` 按顺序串行原子生效、任一块失败按 1-based 序号报错整体回滚，`replace` 显式传 `new_text: ""` 可删行且拒收 `text: ""` 误删回退）、`summary`、`change_summary`、`verified`、场景标签或有效期（支持 `expected_version` 乐观锁与非阻断结构提醒） |
| `kioku_delete` | 写入 | 软删除词条至回收站，并列出当前作用域可读且仍引用此词条的受影响活跃正式记忆反链（`affectedBacklinks`）提醒清理或改链 |
| `kioku_list_credentials` | 只读 | 按可选 `url`（3 档主机/端口/父域匹配）、`query`（4 档关键词排序）与 `limit`（默认 50）检索可见凭据元数据（含 `uris`、`username` 与字段元信息，绝不返回明文） |
| `kioku_save_credential` | 写入 | 平铺参数新建或更新托管凭据（冲突返回 409 非密摘要，更新需 `expected_updated_at` 乐观锁，写后同步派生索引并登记防漏 LRU） |
| `kioku_reveal_credential` | 敏感读取 | 按 `slug` + 指定 `fields`（最多 8 个、默认主字段）+ 必填 `purpose` 受控直取明文（仅明文 `text`、无 `structuredContent`、10 分钟 20 次限频、强制记审计） |

**断链清理豁免（`memory/linkLiveness.ts`）**：词条更新、随手记修订、单条规范与合并重复在校验被移除的 `[[m-xxxxxx]]` 双链时，通过 `loadLiveShortIds` 批量核对目标是否仍存活（未软删除且 `valid_to` 未过期），对指向不存在、已软删除或已过期目标的断链自动豁免，不将其阻断为「丢失双链」；全库链接存活探测（`canInspectGlobalLinkLiveness`）仅向控制台会话与不限场域密钥开放，受限密钥严禁跨场域探测目标存在性。

### 6.3 生命周期钩子与浏览器授权

- **生命周期（`POST /v1/lifecycle/event`）**：处理 `session.start`（启动加载 + 近期摘要 + 项目相关 + 近期更新 + 外链标题索引 `## 正文引用的关联记忆`）、`prompt.submit`（每轮召回，语义 3 秒超时降级，客户端推荐最小请求超时 `>= 5s`；经 `isTrivialRecallPrompt` 自动跳过空白、纯符号及 ≤ 48 字的短寒暄/确认/继续句，避免无效嵌入请求与无关注入）与 `turn.end`（写入轮次缓冲），按 `runtimeFamily` 输出 `claudecode`、`codex`、`zcode`、`gemini`、`agy` 所需的宿主格式或通用 `return_value`。
- **浏览器授权（`/v1/device/*` 与 `/authorize`）**：命令行通过 `/v1/device/authorize` 申请单平台或多平台批量授权并展示 8 位确认码；用户在已登录的 `/authorize` 页面手工输入确认码（不接受 URL 参数，批准按钮不在 `<form>` 内防误回车）并配置 `envs` / `allowedRealms` / 读写与凭据开关；审批后进入 60 秒取走窗，命令行轮询 `/v1/device/token` 时在事务内锁行**惰性签发** `api_keys` 并立即删除申请记录，明文不落库、不经过浏览器。

## 7. 模型库、调用观测与后台任务

实例将模型供应方与业务调用彻底解耦，对应设置页的「模型库 / 功能选用 / 定时计划 / 调用与用量」四项：

- **多供应方模型库（`settings` 键 `model_providers`）**：支持添加多个 OpenAI 兼容渠道，每个渠道独立维护 `baseUrl`、启停开关、AES-256-GCM 加密 API Key（`aad = settings:provider:<providerId>`）以及下属的 `embedding` / `chat_llm` 模型列表（读取旧 `embedding` / `chat_llm` 配置时在内存兼容合成，保存新版后自动清理旧键）。
- **三功能槽位绑定（`settings` 键 `model_bindings`）**：
  - `embedding`：1024 维向量索引模型；仅切换同模型 `baseUrl` 时先执行金丝雀余弦校验（`embedding/canary.ts`，余弦 `>= 0.99` 保留现有向量不触发清库）；更换有效模型或停用时取消进行中的补齐任务、清空旧模型向量并在启用新模型时自动触发后台补齐。
  - `organize`：深度整理与复杂修订所用的对话模型（增量整理、规范整理、跨记忆整理、按说明修订等）。
  - `fast`：轻量与高频任务所用的对话模型（会话摘要抽取、随手记等），支持 `inherit`（继承 `organize` 模型）或 `custom`（独立选用更轻快模型）。
  - `organize` 与 `fast` 各自独立配置思考等级（`reasoningEffort: 'default' | 'off' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max'`，默认 `default` 不注入字段，兼容非推理模型）；默认不注入 `max_tokens`，仅在调用方显式指定或上游回退要求时按缓存上限传参。
- **初始化三步流与模型快速配置引导（`/onboarding`、`settings` 键 `model_onboarding`）**：浏览器首次部署按「1 数据库（预配 `DATABASE_URL` 时跳过）→ 2 账号（`POST /v1/setup` 创建管理员并签发登录会话）→ 3 模型配置（已登录态 `/onboarding`）」推进；连接含已有账号的既有库时同步跳过账号与模型步骤直接登录，`POST /v1/setup` 仍完整兼容无头脚本初始化。`POST /v1/setup` 在库内尚无渠道时同事务写入 `settings.model_onboarding = { status: 'pending' }`（既有无此键实例视为无需引导）；`MeResponse.modelOnboardingPending` 派生为 `status === 'pending' && providers.length === 0`，待引导态下前端路由守卫将普通工作台访问导向 `/onboarding` 并白名单放行 `/authorize`、`/settings/*` 与异常/登录页。引导页提供单渠道默认 4 字段（接口地址、可选 API Key、对话模型 ID 自动绑 `organize` 且 `fast` 设为 `inherit`、1024 维嵌入模型 ID 自动绑 `embedding`）与可展开「为嵌入模型单独指定接口」（两区按组独立校验），支持逐模型测试连通性以及仅配其一或双配保存；经 `PUT /v1/console/settings/models` 保存任意渠道后同事务单向收敛为 `completed`（后续清空渠道不回退），点击「稍后配置」调 `POST /v1/console/settings/models/onboarding/skip` 幂等置为 `skipped`（不写 `audit_logs`、不进入 `transfer` 导出）。跳过前页内以中性提示如实说明基础能力与未启用能力（未配对话模型期间 `turn.end` 直接短路丢弃、会话摘要无法追补；补配嵌入模型后自动回填既有记忆索引），跳过后仅当双模型全缺时于记忆页顶部展示可收起提示条，并在整理页、随手记与编辑页整理菜单提供就地补配入口；「设置 › 模型库」在 0 渠道空态默认复用同一套快速配置表单（支持切出至完整模型库视图）。
- **调用重试、连接池与观测计费（`models/client.ts`、`models/httpPool.ts`、`models/telemetry.ts`）**：通过 `undici` Keep-Alive 连接池（60s 空闲 / 600s 上限）减少冷连接尾延迟与超时；`ModelClientError` 执行分层重试（`408/429/5xx/520–524`、断连、随 `timeoutMs` 联动的 SSE 空闲僵死与未见 `[DONE]` 截断走指数退避 + Full Jitter + `Retry-After`；鉴权/配额/上下文超长/`finish_reason=length` 立即失败，其中整理任务的 `xhigh`/`high` 思考等级遇 `length_limit` 由 `dreamResilience.ts` 自动降档重试；遇 `reasoning_effort` 或 `temperature` 不兼容 400 自动剥离降级并缓存 1h；解析前确定性剥离 `<think>` 块）。`ModelCallRecorder` 按 `Db` 实例异步批量记录每次调用至 `model_call_logs` 并预聚合至 `model_usage_daily`，配合 `model_usage_config`（保留期 7 / 30 / 90 天默认 30 天、可选自动过期关闭的脱敏 2 KB 排障预览、按模型与币种配置的每百万 token 单价）在查询时以 BigInt 定点按**当前单价实时估算费用**（不落盘静态计费）。

pg-boss 运行 6 个队列（`jobs/queue.ts`，通过 `pgBossSsl` 将 `sslmode=require` 统一映射为 `{ rejectUnauthorized: false }`，启用 `useListenNotify: true`、连接池 `max: 3` 与 `cronWorkerIntervalSeconds: 30`；4 个事件队列启用 `notify: true`，2 个小时级定时队列设 `pollingIntervalSeconds: 60` 以降低空闲轮询提交）：

| 队列 | 策略与调度 | 职责 |
|---|---|---|
| `embed-entry` | 批量消费（`EMBED_BATCH` + 24,000 字预算） | 正式词条新建/更新与含结构化信号的活跃 `episode` 按条数与字符预算拆批异步计算 1024 维向量并批量写入 `entry_embeddings`（遇请求超限时自动二分拆批并将单条长文回退至 2,500 字截断；`episode` 仅编码剥离出的偏好与事实信号文本，绝不进入日常 `recall`） |
| `embed-backfill` | `singleton`，支持取消 | 启动时、更换有效嵌入模型后或手动触发时补齐活跃正式词条及含信号活跃 `episode` 的缺失向量，并在 `embedding_text_version` 升级时自动按内容哈希重算受影响的既有正式词条；支持 `POST /v1/console/settings/embedding/backfill/cancel` 中途取消并记录近期补齐历史 |
| `extract-episode` | `stately`，`retryLimit: 1` / `retryDelay: 15s` 指数退避（HTTP 层 `maxRetries: 1`），按 `deviceKey\|projectSlug\|sessionId` 去重 | `turn.end` 满 10 轮立即触发或空闲 10 分钟触发，长回复采用自适应头尾截断，按 `sessionId` 分段调用 `fast` 模型单次三槽分拣 `{ title, summary, facts, directives }`（滚动信号槽满 5 条时新信号优先，顺带零额外 LLM 调用产出 `used_short_ids` 写入无偏召回采纳计数），以 `focus_realms ∩ allowed_realms` 归因场域并将信号零 DDL 存入 `episode.disclosure`；坏 JSON 不删除 `turn_buffer` 并支持 1 次定向语义纠错；提交新 `directives` 后以 fail-open 方式运行写入时指令冲突检测（`directiveConflict.ts`），对同作用域向量近邻（余弦 `>= 0.72`、严守 `canFlowRealmInto` 与场景互斥防线）生成高优先级（`priority = 100`）待确认 `update` 建议 |
| `dream` | `singleton` + 串行队列镜像（等待上限 `DREAM_QUEUE_LIMIT = 5`），支持取消、移出/清空等待队列与历史失败项重试 | 按任务签名去重并串行执行 `standard` / `tidy` / `cross_memory` 整理（遇上游致命故障时自动熔断并中止剩余排队任务）：`standard` 按 `version > dream_checked_version` 结合 `entry_links`、pgvector 余弦近邻与全文近邻审阅变动记录（透传已有出链与 `verified_at`，拦截丢失双链或越界场域的整篇 `update`，失败词条进 `dream_failed_cooldown` 冷却）；`tidy` 3 路受控并发（共享 429 冷却降并发、鉴权/配额熔断、记录结构化 `failedItems` 供 `POST /v1/console/dream/runs/{runId}/retry` 重试）附带高频主题词表规范标题、归档旧日志并收敛 `topics`（1–5 个）与 `disclosure`；`cross_memory` 走四阶段漏斗（Stage 0 场域硬边界 → Stage 1 零 LLM 候选图与互斥环境/项目合并守卫 → Stage 2 查重簇、跨 ≥ 2 次独立会话重复偏好拾遗、带事实向量的会话反向对账、基于二级小节大纲与局部补丁的 `reconcile`、缺失双链、常驻减肥 6 类 Micro-Task → Stage 3 去重落库），产出全部 7 类待确认建议（`distill_episode` 支持显式放宽 `projects`/`envs` 与建议 `proposed_boot_mode`，严守 `realms` fail-closed）。所有建议按 `fingerprint` 去重落库，待确认列表（`loadInbox` / `inboxOrdering.ts`）按影响优先级排序（`priority DESC` > `update` > `merge_duplicates` > `distill_episode` > `adjust_boot_mode` > `mark_stale` > `link_entries` > `tidy`，同级按 `created_at DESC, id DESC`），人工单条或批量确认（`batch-apply`）并校验乐观锁版本应用；纯维护与整理应用写路径在原版本已审阅且未改场景时顺延 `dream_checked_version` 与 `tidy_checked_versions`；合并重复在事务内检查双链/凭据并集、同场域防线与最高 `boot_mode` 继承，并自动重定向全库活跃记忆的 `[[old]]` 反链 |
| `dream-cron` | `singleton`，每小时 41 分巡检 | 轻量周期探测队列：当 `dream` 无运行中/排队任务且 `organize` 槽位已启用时，按 `standard` / `cross_memory` / `tidy` 各自独立开关与周期（1–720 小时）将到期模式依次投递至 `dream` 队列（有手动任务活动时自动顺延至下一周期；首次启用对话模型且未手工配置定时整理时自动开启 `standard` 24h） |
| `cleanup-expired` | `singleton`，每小时 17 分 | 清理过期 `sessions`、过期 `device_grants`、闲置超 24 小时的 `turn_buffer`（清理前对 20m–80m / 3h–4h / 12h–13h 三个退避窗口内遗留的失败桶自动补投 `extract-episode` 防静默丢轮）、软删除超 30 天的回收站词条及关联/孤立 `pending` 建议物理删除（可恢复期内保持 `target_deleted` 语义）、已过期/软删 `episode` 的信号向量、过期超 30 天 `episode` 物理清理及关联 `pending` 建议删除、已应用超 30 天的 `dream_suggestions`（已驳回建议在 30–180 天清空大文本保留轻量 `fingerprint` 墓碑防重复复活，超 180 天物理清理）、`tidy_checked_versions` / `dream_failed_cooldown` 失效键裁剪，以及按 `model_usage_config.retentionDays`（7 / 30 / 90 天，默认 30 天）按 `ctid` 分批清理超期 `model_call_logs`、超过 365 天的 `model_usage_daily` 与超过 90 天的 `audit_logs` |

除后台队列外，编辑页还提供**不占全局 `dream` 锁**的单条主动整理接口：`POST /v1/console/entries/{shortId}/tidy/preview`（SSE 阶段进度 + 5s 心跳 + 中止取消，先做结构检查自动修复再完整正文规范并校验完整性，无需修改时同步记录 `tidy_checked_versions`）与 `/tidy/apply`（强校 `expectedVersion` 乐观锁，支持一键应用或暂存至整理，直接写入记为独立来源 `tidy:single`）、以及 `POST /v1/console/entries/{shortId}/cross-check`（以当前记忆为锚点跑 Stage 1 + 查重簇、两阶段关联事实对账与补链，并在抽屉内分区展示当前记忆建议与连带发现的关联记忆修订建议）。

## 8. 管理界面（3+1 工作台）与界面用语

管理界面采用极简纸墨（Paper & Ink）零圆角设计，浅色与深色两套主题集中在 `apps/web/src/assets/css/main.css` 与 `apps/web/src/theme.ts`，层次全靠 1px 墨线（`--ui-rule`）与次级细线表达，不使用阴影，不再保留旧版 6×4 地层色带与纹理；砖红（`error`）为全站唯一强调色，仅用于告警、待确认建议计数与破坏性操作。所有图标均在 `apps/web/src/icons.ts` 登记并在构建时打包，不向第三方发起字体或图标请求。

主导航包含 4 个顶级入口（辅以全局命令面板 `⌘K`）：

- **记忆（`/memories`）**：左栏按包含关系组织为「全部记忆（含常驻[全局全文 / 场景全文 / 目录常驻]与按需）」「近期摘要」「回收站」及高频项目目录（默认展示 Top 5 与可搜索项目弹层），支持轻量批量整理模式（选 2–20 条规范所选或查重与关联），「常驻」顶栏显示真实分层水位；右栏阅读态提供一步切换三态常驻与适用场景的 Popover、「整理」下拉菜单（按说明修订 / 规范此条 SSE Diff 抽屉 / 查重与关联内联审阅抽屉）、待确认建议直达链接、3px 墨线「现行概要」、重复首行 H1 抑制与宽屏弹性辅助轨（目录、双链置前与默认折叠的近期演进）；编辑态支持标题轻提醒与拆出至变更说明、常驻软提醒、明文前缀提示（`secretHint.ts`）、`[[m-xxxxxx]]` 双链补全跳转及语义化版本历史抽屉。
- **整理（`/organize`，兼容 `/inbox` 重定向）**：采用与记忆页同构的常驻三栏工作台——左轨集中承载「全部建议（含逐条核对与可批量应用）」与非零类型筛选、四项「发起整理」触发动作（增量整理、规范整理、查重与关联、零模型结构检查）及底部调度微条（审校态与窄屏抽屉内提供轻量「模型与排期」浮层，空态桌面直视右栏概览时不重复出现）；中栏提供实时关键词筛选、队列重新整理与多选批量条（低风险项可批量应用，高风险或含护栏告警项逐条核对）；右栏有建议时呈现 65% 纯亮纸变更区 / 35% 整理依据与护栏双栏审校（应用后提供 8 秒「撤销」提示），无建议时呈现单屏免滚的纸墨通栏「整理概览」（对话模型、待整理余量、三模式定时排期及单行上次运行）；全站异步队列与完整近期运行记录（记忆整理与向量索引补齐）统一收口在顶栏「后台任务」抽屉（近期记录常驻展开）；零成本「结构检查」抽屉同步展示自动修复项与全库悬空断链。
- **凭据（`/credentials`）**：左轨提供「全部凭据」与「访问记录」上下文切换——列表态下方展示「标签」「场域」多选正交筛选，日志态下方切换为「操作类型」「操作来源」筛选；中栏列表行直显名称、场域、用户名/网址、`slug` 与标签，全局 `⌘K` 搜索纳入 `uris` 与 `username` 匹配；新建与编辑首屏收敛为「名称 / 标识 / 网址 / 用户名 / 密码或密钥」+ 支持逐项切换机密/明文属性的「附加字段（支持原样多行粘贴）」，留空省略、编辑清空走 `removeFields`；详情阅读态采用舒展单栏，顶栏展示场域策略、标识、最近取值与创建时间并支持按需滑出单条「访问与变更记录」抽屉，正文直显网址、用户名与明文字段，机密字段按需单字段或全量解密至组件局部状态（切换或关闭立即清空，绝不进 Query 缓存），下方宽行展示关联访问密钥；切换到左轨「访问记录」（`/credentials?view=logs`）可集中查阅全部凭据日志（左侧筛操作类型与操作来源，右侧筛凭据与拒绝状态，涵盖已删除凭据与跨凭据拒绝事件，点击现存标识直达详情）。
- **设置（`/settings/:tab`）**：左侧目录轨分为三组十项（`2 / 4 / 4`，版本号收口在账号菜单与移动导航抽屉底部直达「关于」，顶栏仅对 `dev` / `edge` / `dirty` 非正式构建展示轻微标识）——**接入**（**终端与密钥**：MCP 地址、一键登录命令、浏览器授权与访问密钥签发/筛选/编辑/轮换/吊销，支持配置启动默认场域；**系统功能**：实例化热启停托管凭据等系统模块，左轨微标复用 `me.features` 零额外请求，停用时显示休眠凭据条数并清理前端凭据缓存）、**模型与整理**（**模型库**：OpenAI 兼容渠道与模型管理，0 渠道空态默认呈现一步快速配置并支持切换完整管理视图；**功能选用**：嵌入与向量索引、深度整理、快速任务选用、思考等级与补齐索引；**定时计划**：三模式定时开关与周期；**调用与用量**：调用总览、消耗趋势、调用日志与模型单价/保留设置）、**账号与数据**（**账号与登录设备**：显示名、语言设置、改密与活跃登录设备管理；**安全与变更记录**：只读展示账号登录、访问密钥、模型/系统功能配置与备份迁移等系统级变更记录，排除高频凭据读取；**备份与迁移**：JSON / Markdown 导出、口令加密凭据备份与 Kioku / Lore 两步导入；**关于**：通过 `GET /v1/console/system` 展示当前服务版本与构建指纹、脱敏运行环境、数据库与扩展状态、主密钥不可逆指纹、数据规模、开源信息与一键复制诊断信息，并在页内提供按通道区分的新版本检测（正式版比对 GitHub `releases/latest` 语义化版本，`edge` 比对 `refs/tags/edge` 提交与变更对比，开发构建归入 `dev` 通道默认跳过自动检测、手动触发时同时拉取最新正式版与 `edge` 提交作参考；正式版与 `edge` 默认按 24 小时缓存自动检测且可在页内关闭，支持随时手动触发））。

### 8.1 全局界面文案原则与底线

管理界面（`apps/web/src/`）与共享契约（`packages/contracts/src/`）的用户可见文案遵守简洁、克制、专业书面语原则；核心红线由 `apps/web/src/__tests__/copyRules.test.ts` 自动扫描，细节修辞交由 Code Review 守门：

1. **专业书面、去人称化**：面向个人开发者与运维使用者，禁用口语（如「删不掉」「用不了」「去看看」「看这 N 条」）与第一/二人称（「你」「我已」）；确需指代操作者时用「本人」「当前账号」或省略主语。
2. **只讲业务结果，不暴露内部黑话**：界面不出现数据库表名、底层协议键（`reasoning_effort`）或架构黑话（`Dream`、`URI`、`词条`、`节点`、`坐标`、`宿主`、`槽位`、`快照`、`安全重放`、`策展`、`分区`、`回溯`）；不讲权限实现（「读得到 / 读不到」）。
3. **零冗余安抚与零多余提示**：不写显而易见的点击指引、回收站可恢复安抚、加密机制自夸与机械流程预告。
4. **中文标点与数字排版**：中文文案统一全角标点与单字符省略号 `…`（禁用 `……`），中英/数字间留 1 空格；括号仅放计数、单位或快捷键；量词统一（记忆/凭据/建议/日志用「条」，访问密钥/主题/渠道/模型用「个」不用「把」，设备用「台」）。
5. **词性对称与高频动词一意一词**：导航/Tab/列头统一名词短语，操作按钮统一动词短语；新建主实体用「新建」、追加子项用「添加」、软删除用「移入回收站」、永久删除用「彻底删除 / 删除」、回收站复原用「恢复」、历史回滚用「还原」、清空筛选用「清除筛选」。
6. **不可逆确认弹窗（`ConsequenceModal`）**：标题用简短疑问句点明对象，后果列事实影响，主按钮直述动作（动词 + 宾语，不写裸「确认 / 确定」）。
7. **核心产品术语对照**：`entry` 称「正式记忆 / 记忆」，`episode` 称「会话摘要」，`m-xxxxxx` 称「短 ID」，`boot_mode` 称「按需召回 / 目录常驻 / 全文常驻」，`disclosure` 称「召回时机 / 信号要点」，`dream` 称「整理 / 整理页 / 待确认建议」，访问密钥不称「Key」，凭据秘密值称「令牌」而非「Token」（`Token 用量` 与外部 Lore `API Token` 除外）。

**自动化门禁（`copyRules.test.ts`、`securityGuards.test.ts`、`styleConsistency.test.ts`、`tokens.test.ts`）**：

- `copyRules.test.ts`：扫描三语界面与契约文本，拦截核心内部黑话、人称口语、六点省略号及英文词典未翻译中文；
- `securityGuards.test.ts`：锁死一次性密钥明文弹窗 `:dismissible="false" :close="false"`、`/authorize` 批准钮不在 `<form>` 内、`ConsequenceModal` 不用 `<form>`、凭据明文不进 Query 缓存且无关模块不调用 `revealCredential`、以及 `icons.*` 全量注册打包；
- `styleConsistency.test.ts` & `tokens.test.ts`：锁死纸墨浅/深色 WCAG 4.5:1 对比度、零圆角、零阴影、零硬编码色值/字体、零原生 checkbox/select、零 `<12px` 字号及 `theme.ts` 下拉防截断。

### 8.2 全局多语言支持（`en` / `zh-CN` / `zh-TW`）

Kioku 与 `kioku-plugins` 全局支持**英文（`en`，默认）**、**简体中文（`zh-CN`）**与**繁體中文（`zh-TW`）**，零新增运行依赖：

- **共享契约（`packages/contracts/src/i18n.ts`）**：统一语言归一化（`zh-TW`/`zh-HK`/`zh-MO`/`zh-Hant` → `zh-TW`，`zh`/`zh-CN`/`zh-SG`/`zh-Hans` → `zh-CN`，`en*` → `en`）、`Accept-Language` 权重解析及 `formatFirstIssue` / `localizeContractMessage` 校验错误本地化。
- **服务端（`apps/server/src/i18n/`）**：请求级按 `Accept-Language` 覆盖，否则回退实例默认语言（零 DDL 存于 `settings` 表键 `locale`，兜底 `KIOKU_LOCALE` / `KIOKU_LANG` / 生产默认 `en`）；覆盖全部 HTTP 错误、SSE 进度、MCP 工具说明与格式化输出、在场引擎（`<kioku-boot>` / `<recall>` 引导与繁中寒暄过滤）、后台抽取与整理 LLM 提示词以及 `kioku-ctl`（`--lang` / 环境变量）。Agent 通过 MCP 写入的记忆与托管凭据自然语言字段（名称、标题、正文、说明、变更与审计用途）在工具说明与会话引导中统一约定跟随实例默认语言（`settings.locale`），与后台异步抽取、整理保持一致。`GET/PUT /v1/console/settings/locale` 供控制台调整实例默认语言，初始化页（`POST /v1/setup`）同步写入当前选择语言。
- **管理界面（`apps/web/src/i18n/`）**：响应式 `useI18n`（`localStorage` 键 `kioku.locale`，默认 `system` 跟随浏览器并回退 `en`），联动 `@nuxt/ui/locale`（`en` / `zh_cn` / `zh_tw`）、`<html lang>`、`document.title` 与请求头 `Accept-Language`；在登录/初始化/授权等未登录页右上角（`LocaleSwitch.vue`）、用户菜单与「设置 › 账号与登录设备」提供切换入口，并在设置中分离维护「界面语言」与「服务默认语言」。
- **插件与命令行（`kioku-plugins`）**：`@kioku-memory/core` 零依赖 `lib/i18n.mjs` 同步至全部 JS 插件，Python Hermes 对应 `plugins/hermes/i18n.py`；优先级 `--lang` > `KIOKU_LANG` / `KIOKU_LOCALE` > `<configDir>/config.json`（由 `kioku lang` 与 TUI `[L]` 快捷键维护）> `LC_ALL` / `LC_MESSAGES` / `LANG` > 系统区域（兜底 `en`），全部出站请求自动附带 `Accept-Language`。
- **文档与对外清单**：两仓根 `README.md`、子包与各插件 `README.md`、`package.json` 及插件市场清单默认提供英文，根部附 `English | 简体中文 | 繁體中文` 切换链接与 `README.zh-CN.md` / `README.zh-TW.md`。
