<p align="right"><a href="../deploy.md">English</a> | 简体中文 | <a href="../zh-TW/deploy.md">繁體中文</a></p>

# 部署与运维

Kioku 服务端镜像直接内置并托管 Web 管理界面；搭配预装 `pgvector` 与中文分词（`zhparser`）的 PostgreSQL，整套服务仅需两个容器即可运行。完整环境变量见文末 [配置项参考](#配置项参考)。

## 启动

### 使用发布镜像

无需克隆代码仓库，在独立目录中准备 `compose.yaml` 与 `.env` 即可启动：

```bash
mkdir kioku && cd kioku
curl -fsSLO https://raw.githubusercontent.com/lonelyman0108/kioku/main/compose.yaml
curl -fsSL -o .env https://raw.githubusercontent.com/lonelyman0108/kioku/main/.env.example
# 按 .env 中的注释生成密码与主密钥
docker compose up -d
```

镜像同时发布在 GHCR（`ghcr.io/lonelyman0108/kioku`、`ghcr.io/lonelyman0108/kioku-postgres`）与 Docker Hub 同名仓库（`lonelyman0108/kioku`、`lonelyman0108/kioku-postgres`）。若拉取 GHCR 较慢，去掉 `compose.yaml` 中两处 `ghcr.io/` 前缀即可。两个镜像共用 `.env` 中 `KIOKU_TAG` 指定的标签：

| 标签 | 含义 |
|---|---|
| `latest` | 最新正式版（默认） |
| `X.Y.Z` | 固定不可变正式版，推荐生产环境升级时使用 |
| `X.Y` | 该次版本系列下的最新补丁版 |
| `edge` | `main` 分支最近一次通过 CI 的提交构建，不保证稳定性 |
| `sha-<短提交>` | `main` 不可变提交构建，用于回滚 `edge` 部署 |

`latest` 始终指向版本号最高的正式版：对旧次版本系列补发维护补丁（如 `0.2.0` 发布后再发 `0.1.5`）只会更新 `0.1`，不会改动 `latest`。预发布版本（如 `0.1.0-rc.1`）仅发布精确标签，不推进 `latest`。两个镜像均提供 `linux/amd64` 与 `linux/arm64` 多架构构建。

### 从源码构建

修改代码或需要在本地构建镜像时，在仓库根目录使用 `docker-compose.build.yml`：

```bash
git clone https://github.com/lonelyman0108/kioku && cd kioku
cp .env.example .env      # 按注释生成密码与主密钥
docker compose -f docker-compose.build.yml up -d --build
```

两份 compose 文件共用相同的项目名（`kioku`）与数据卷名（`pgdata`、`kioku-data`），在预构建镜像与源码构建之间切换不会丢失数据。下文命令以 `compose.yaml` 为例；源码构建时在 `docker compose` 后加 `-f docker-compose.build.yml`，并将 `pull` 改为 `build`。

### 访问与首次初始化

启动前请先确认 `.env` 中的 `KIOKU_COOKIE_SECURE`：走 HTTPS 时保持 `true`；仅在局域网纯 `http://` 访问控制台时改为 `false`，否则浏览器会拒收登录 Cookie 并不断跳回登录页（`http://localhost` 属于安全上下文，无需修改）。

打开 `http://<host>:18920`（例如 `http://127.0.0.1:18920`）进入初始化向导。输入服务日志中打印的初始化码（`docker compose logs kioku`，或在 `.env` 中通过 `KIOKU_SETUP_CODE` 指定固定值），确认数据库并创建唯一的管理员账号。登录后将进入可选的 **模型配置** 引导页（`/onboarding`），可一次性配置 OpenAI 兼容对话模型与 1024 维嵌入模型（共用同一端点或为嵌入模型单独指定端点），也可点击 **稍后配置** 跳过，随时在 **设置 › 模型库** 补配。完成后可在 **设置 › 终端与密钥** 签发访问密钥，或运行 `npx @kioku-memory/cli` 经浏览器确认授权接入：

- MCP：`http://<host>:18920/v1/mcp`（Streamable HTTP，`Authorization: Bearer <访问密钥>`）
- 生命周期钩子：`POST /v1/lifecycle/event`；完整 HTTP 契约见 `/v1/openapi.json`

## 数据库初始化与连接池兼容

Kioku 支持两种方式提供数据库连接：

- **环境变量预配（`DATABASE_URL`）**：设置 `DATABASE_URL`（两份 compose 文件默认均已配置，`db` 容器首次启动会自动创建应用角色、数据库与所需扩展）。当数据库通过启动检查且尚无账号时，`/setup` 会自动跳过第 1 步，直接进入第 2 步（创建管理员账号），并在表单上方展示配置来源与可折叠的脱敏连接摘要。
- **通过初始化页配置**：未设置 `DATABASE_URL` 时，服务仍会启动并仅开放初始化接口（其余业务接口返回 `503`）。第 1 步填写主机、端口、库名、用户名、密码与 SSL 模式（`disable`、`require`、`verify-full`），并支持在浏览器本地粘贴连接串自动拆分字段。依次点击 **检查** 与 **保存并连接**，Kioku 会立即建连、执行迁移并拉起后台队列，无需重启。连接信息会以 `600` 权限写入 `<KIOKU_DATA_DIR>/kioku.json` 且不再支持在界面修改；日后变更需编辑 `kioku.json` 或改用 `DATABASE_URL` 并重启（`DATABASE_URL` 优先级高于 `kioku.json`）。

**数据库检查验证哪些项目：**

- 连接串语法与连通性（报错仅返回安全的故障类别——不可达、认证失败、超时、库不存在等，绝不暴露连接串或底层驱动明细）。
- 单人自托管 Kioku 不启用行级安全（RLS），只要目标角色在目标库/模式（含 PostgreSQL 15+ 的 `public`）上具备 `CREATE` 写权限，普通应用角色与超级用户均可接入。
- 目标数据库必须已安装 `vector`（`pgvector`）与 `zhparser` 两个扩展。
- 包含旧架构基线前表结构（`pre_baseline`，早于 `0000_baseline`）的数据库会被拒绝，请使用空白数据库重新初始化。
- 已执行过基线迁移但尚无账号的库视为可用空库并正常走初始化；已有账号的既有 Kioku 库连接后直接进入登录页；存在无关业务表时会给出提醒。

**使用超级用户一键建库：** 若既有 PostgreSQL 服务器仅提供超级用户凭据，可在初始化页选择超级用户初始化并填写目标应用角色名与库名。Kioku 会自动创建带随机密码的 `NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE` 应用角色、新建数据库、安装 `vector` 与 `zhparser`，并仅保存应用角色的连接信息；超级用户凭据绝不落盘、不写日志。若自有 PostgreSQL 缺少这两个扩展，请改用 `kioku-postgres` 镜像（`docker/postgres`）或在宿主机安装 `pgvector` 与 `zhparser`。

**PgBouncer 与 SSL 兼容：** `postgres.js` 连接选项刻意不发送额外启动参数，确保在 PgBouncer 等连接池后正常工作（只读探测在事务内执行 `set local statement_timeout` 而非会话启动参数）。针对 `pg-boss` 后台队列，`sslmode=require` 会自动映射为 `{ rejectUnauthorized: false }`，使 `node-postgres` 行为与标准 `libpq` / `postgres.js` 对齐，避免将其误作 `verify-full`。

**持久化数据目录（`KIOKU_DATA_DIR`）：** 容器内默认为 `/data`（compose 中对应 `kioku-data` 数据卷）。通过初始化页配置数据库时必须持久化挂载该目录，否则重建容器后丢失 `kioku.json` 会退回初始化流程。

**启动退避重试与只读诊断态：** 当已配置的数据库（`DATABASE_URL` 或 `kioku.json`）在启动时遇到瞬时故障（不可达、超时、认证失败、库不存在），Kioku 会保持进程存活（`state = 'unavailable'`）并按指数退避重试（5 秒起，上限 60 秒），恢复后自动切换至正常服务态。重试期间 `/v1/health` 返回 `503`，控制台展示数据库暂不可用页面（含故障类别、排查提示与脱敏目标摘要，不开放初始化页、不生成初始化码）。遇到非瞬时阻塞项——`DATABASE_URL` 格式非法、缺少扩展、写权限不足、旧架构库结构、未知新迁移或主密钥不匹配——服务进入只读诊断态（`state = 'failed'`，`/v1/health` 返回 `503`、业务接口暂停、初始化保持锁定），在控制台呈现结构化检查项而不陷入崩溃重启循环。修复数据库侧问题（如安装扩展或补齐权限）后，点击 **重新检查**（`POST /v1/setup/database/retry`）即可无需重启直接热恢复。静态配置错误（`kioku.json` 损坏、非法的 `KIOKU_SETUP_CODE` 或 `KIOKU_MASTER_KEY` 格式）仍会在启动时快速失败。

**初始化码与脚本化初始化：** 仅在尚待初始化（未配置数据库或尚未创建管理员账号）时才会生成初始化码。随机生成的初始化码具备 130 位熵，每次重启轮换，并在创建账号后立即失效；错误尝试按客户端限流（15 分钟内最多 5 次，IPv6 按 `/64` 归组），不设全实例上限。自动化部署可通过 `KIOKU_SETUP_CODE` 固定初始化码（去除空白与连字符后需 16–128 字符，例如 `openssl rand -hex 16`）。

脚本化初始化时，先配好 `DATABASE_URL` 与 `KIOKU_SETUP_CODE` 并启动服务，再直接向 `/v1/setup` 发送 POST（初始化码放在 JSON 请求体中，不进 URL；返回 HTTP `201` 即完成且不强制配置模型；`locale` 可选，接受 `en`、`zh-CN` 或 `zh-TW`；即便初始化后模型引导仍处于待处理态，`/authorize` 与 `/settings/*` 仍可正常访问）：

```bash
curl -fsS -X POST http://127.0.0.1:18920/v1/setup \
  -H 'content-type: application/json' \
  -d "{\"setupCode\":\"$KIOKU_SETUP_CODE\",\"username\":\"admin\",\"displayName\":\"Admin\",\"password\":\"<至少10位密码>\",\"locale\":\"zh-CN\"}"
```

## HTTPS 与反向代理

在 `localhost` 以外暴露服务（例如 `https://kioku.example.com`）时，请在前端部署 HTTPS 反向代理：

- 保持 `KIOKU_COOKIE_SECURE=true`。
- 将 `KIOKU_TRUSTED_PROXIES` 设为 Kioku 前方的受信代理层数（如单层反代设为 `1`；Kioku 从 `X-Forwarded-For` 右侧解析真实客户端 IP），确保登录限流作用于真实来源地址。
- 在 `.env` 中设置 `KIOKU_BIND=127.0.0.1`，限制端口仅对本机反代开放，避免外部绕过反代伪造 `X-Forwarded-For`。
- 如需 HSTS，请在反向代理侧配置；Kioku 本身不下发 HSTS 响应头。

## 语言与国际化

Kioku 在 Web 控制台、HTTP / MCP / 在场引擎端点、后台整理提示词、`kioku-ctl` 以及 CLI / 插件全栈支持三语：`en`（English）、`zh-CN`（简体中文）与 `zh-TW`（繁體中文）。

- **实例默认语言：** 持久化存于数据库（`settings` 键 `locale`），可在 **设置 › 账号与登录设备** 修改或于 `POST /v1/setup` 时指定。数据库尚未写入时回退至 `KIOKU_LOCALE`（或 `KIOKU_LANG`）。该默认语言决定后台任务（会话摘要抽取、定时/手动整理）以及未携带 `Accept-Language` 请求头的客户端输出语言。
- **单次请求覆盖：** HTTP、MCP 与生命周期接口自动遵循标准 `Accept-Language` 请求头（Web 控制台与 `kioku` CLI/插件均会自动附带）。

## 模型配置

模型为可选增强项——零模型即可运行核心记忆与托管凭据服务。创建管理员账号后可在引导页 `/onboarding` 立即配置，也可随时在 **设置 › 模型库**（0 渠道时默认展示一步快速配置表单）、**功能选用**、**定时计划** 与 **调用与用量** 中管理。逐项功能在各档位下的可用状态见 [按需配置模型](../../README.zh-CN.md#按需配置模型)：

| 配置档位 | 外部模型依赖 | 事后补配行为 | 适用场景 |
|---|---|---|---|
| 零模型 | 无（完全离线） | 随时启用，不影响既有记忆 | 极简部署、纯 MCP 主动记忆与凭据管家 |
| 仅嵌入 | 1024 维嵌入端点 | 启用后自动为既有记忆补建索引 | 零后台整理开销，强化语义与跨语言检索 |
| 仅对话 | OpenAI 兼容对话端点 | 首次启用自动开启 24h 增量整理（未改排期时）；停用期轮次不缓冲、不追补 | 已有对话端点，需要自动摘要与规范整理 |
| 嵌入 + 对话 | 1 嵌入 + 1 对话（`fast` 默认继承） | 自动补建索引并开启 24h 增量整理（未改排期时）；停用期轮次不追补 | 长期多端重度使用，完整自动养护闭环 |

- **嵌入模型：** 固定 1024 维；连通性测试同时校验端点可达性与向量维度。启用、更换或停用嵌入模型时会自动清理旧模型向量，并在启用新模型后自动触发后台补齐（也可手动触发补齐）。
- **对话与整理模型：** 支持独立绑定 `fast`（会话摘要抽取与轻量任务，默认继承 `organize`）与 `organize`（后台与按需整理：`standard` / `tidy` / `cross_memory`），各自独立配置 `reasoningEffort`（`default` 不注入字段）。定时整理周期范围为 1–720 小时（默认：增量整理 24h、规范整理 72h、查重与关联 168h；首次启用对话模型且未手工改过排期时，系统自动开启 24h 增量整理）。模型档位选型与多轮 `reasoningEffort` 实测数据见 [模型选型与思考等级参考指南](model-selection.md)。
- 保存加密的上游渠道 API Key 需要配置 `KIOKU_MASTER_KEY`（密文存入 `settings`）；无需鉴权的本地 OpenAI 兼容端点即使未配主密钥也可配置。

## 运维自检

在服务端容器内执行 `kioku-ctl status` 可进行只读巡检，核对数据库连通性、角色权限、`vector` 与 `zhparser` 扩展、待执行迁移以及 `KIOKU_MASTER_KEY` 是否能解密全部密文（传 `--json` 输出结构化 JSON，传 `--lang <en|zh-CN|zh-TW>` 覆盖输出语言；绝不打印密码或密钥）：

```bash
docker compose exec kioku kioku-ctl status
# 可选：JSON 输出或显式指定语言
docker compose exec kioku kioku-ctl status --lang zh-CN --json
```

## 导出、备份与自动清理

- **备份与迁移（Web 控制台）：** 在 **设置 › 备份与迁移** 可将全部活跃记忆导出为 JSON 或 Markdown；JSON 导出可选用用户口令以 AES-256-GCM 一并加密导出托管凭据。两步预览并应用导入支持 Kioku 备份与外部 Lore 导出（上传文件或填地址拉取），绝不覆盖已有记录；完整迁移步骤见 [从 Lore 迁移到 Kioku](migrate-from-lore.md)。
- **整库备份与恢复：** 使用 PostgreSQL 原生 `pg_dump` / `pg_restore` 备份整个实例，并将 `KIOKU_MASTER_KEY` 与数据库备份分开妥善保存（丢失主密钥将永久无法解密托管凭据与已保存的模型 API Key）：

```bash
mkdir -p ~/kioku-backup
docker compose exec db pg_dump -U postgres -Fc kioku > ~/kioku-backup/kioku-$(date +%F-%H%M%S).dump
```

- **自动清理：** 每小时后台清理任务会自动移除过期登录会话、过期浏览器授权申请、闲置超 24 小时的轮次缓冲、回收站超 30 天的记忆（连同其关联或孤立的待确认建议）、过期超 30 天的会话摘要（连同其关联待确认建议与信号向量）、已处理超 30 天的整理建议、`tidy_checked_versions` / `dream_failed_cooldown` 失效键、按保留期清理超期模型调用明细与日汇总，以及超过 90 天的安全审计记录。

## 升级与回滚

### 升级

升级前先做一次完整数据库备份，再切换镜像标签。前向数据库迁移会在启动时自动执行。迁移仅支持前向升级：旧版服务端镜像连上包含未知新迁移的数据库时会进入只读诊断态（`state = 'failed'`，`/v1/health` 返回 `503`）。此外，扁平 V2 基线（`0000_baseline`）不兼容基线前的旧架构库，须使用空库重新初始化。

若跟踪 `latest` 等可变标签，升级前先从 `http://<host>:18920/v1/health` 记录当前版本号；若跟踪 `edge`，先记下运行中镜像的提交指纹：

```bash
docker inspect --format '{{ index .Config.Labels "org.opencontainers.image.revision" }}' "$(docker compose images -q kioku)"
```

随后拉取并重启：

```bash
docker compose pull
docker compose up -d
```

源码构建方式请拉取最新提交后执行 `docker compose -f docker-compose.build.yml up -d --build`。

### 回滚

先停止 Kioku，将已迁移的数据库重命名留存，新建一个归属 `kioku` 的空库并导入升级前的备份，再把 `.env` 中的 `KIOKU_TAG` 改回旧版本（`edge` 改为 `sha-<7位提交>`）后重启。**不要**直接对已升级过的库执行 `pg_restore --clean`（新增表与函数会残留并影响后续迁移）：

```bash
docker compose stop kioku
docker compose exec db psql -U postgres -c 'ALTER DATABASE kioku RENAME TO kioku_upgraded'
docker compose exec db createdb -U postgres -O kioku kioku
docker compose exec -T db pg_restore -U postgres --exit-on-error -d kioku < ~/kioku-backup/<升级前快照>.dump
docker compose up -d
```

确认旧版本恢复健康后，再删除留存库（`docker compose exec db dropdb -U postgres kioku_upgraded`）。

## 结构化日志与安全审计

Kioku 将高频排障日志与持久化安全审计严格分离：

- **结构化 JSON `stdout` 日志（`KIOKU_LOG_LEVEL`）：** 向容器标准输出写入 NDJSON 记录（`kind: "access" | "audit" | "job" | "app"`，通过 `docker compose logs kioku` 查看）。默认 `info` 级别会省略常规健康检查、静态资源、建议列表轮询与待审批授权轮询（`debug` 级别包含）；`4xx`/`5xx`、慢请求（`>= 1s`）以及 MCP HTTP 200 内部工具报错自动升格为 `warn`/`error`。高频只读接口（`boot`、`recall`、`lifecycle`、MCP 只读）与未认证 `401`/`429` 仅输出到 stdout，绝不写入 PostgreSQL。
- **持久化安全审计（`audit_logs`，保留 90 天）：** 低频高危操作——凭据取值/查看/增删改、登录/吊销会话/改密、访问密钥生命周期、浏览器授权审批与领取、导出导入、彻底删除记忆以及模型库变更——会持久化存入 PostgreSQL 并在 90 天后自动清理。可在 Web 控制台 **设置 › 账号与登录设备** 查看全局可筛选记录，或在单条凭据右栏查看 **访问与变更记录**。
- **备份范围：** 控制台的 JSON / Markdown 导出有意排除 `audit_logs` 与凭据的 `lastUsedAt` 元数据；完整归档请使用 `pg_dump`。

## 主密钥轮换

由于单人实例密文条目极少，主密钥轮换在服务**启动时同步完成**，在对外接收流量前重封全部托管 `credentials` 与 `settings` 中的上游模型 API Key：

1. 将当前密钥移至 `.env` 的 `KIOKU_MASTER_KEY_PREVIOUS`，生成新密钥（`openssl rand -base64 32`）填入 `KIOKU_MASTER_KEY`。
2. 重启服务（`docker compose up -d`）。对外服务前，Kioku 会用新主密钥重封全部由旧密钥包裹的数据密钥，并在日志输出轮换摘要。
3. 确认启动成功且 `kioku-ctl status` 健康后，从 `.env` 删除 `KIOKU_MASTER_KEY_PREVIOUS` 并再次重启，同时离线妥善保管新主密钥。

若尚未完成重封就提前移除 `KIOKU_MASTER_KEY_PREVIOUS`，服务会进入只读诊断态（`state = 'failed'`，`/v1/health` 返回 `503`）并提示保留旧密钥。

## 配置项参考

### 服务端运行时环境变量

| 变量 | 默认值 | 说明 |
|---|---|---|
| `DATABASE_URL` | 可选 | PostgreSQL 连接串，优先级高于 `<KIOKU_DATA_DIR>/kioku.json`；两者均未设时仅开放初始化页 |
| `KIOKU_DATA_DIR` | `apps/server/.data`（镜像内 `/data`） | 存放经初始化页写入的 `kioku.json`；未设 `DATABASE_URL` 时 `kioku-ctl status` 也读取此目录 |
| `KIOKU_LOCALE` / `KIOKU_LANG` | `en` | 可选实例默认语言（`en`、`zh-CN` 或 `zh-TW`，`KIOKU_LOCALE` 优先于 `KIOKU_LANG`），在数据库尚未保存 `settings.locale` 前生效 |
| `KIOKU_LOG_LEVEL` | `info` | 结构化 JSON `stdout` 日志级别（`debug`、`info`、`warn`、`error` 或 `silent`）；除 `silent` 外安全 `audit` 通道恒定输出，非法值会阻止启动 |
| `KIOKU_RECALL_MIN_SCORE` | `0.22` | 可选混合检索静音门槛（`0`–`1` 小数），仅在向量 + 全文混合召回生效时启用（`prompt.submit`、`POST /v1/recall` 与 `kioku_search`）；纯全文回退保持 `0.22`，1 跳双链邻居按衰减系数缩放。更换嵌入模型后建议重新标定，非法值会阻止启动 |
| `KIOKU_SETUP_CODE` | 随机生成 | 固定初始化码（去除空白与连字符后需 16–128 字符，过短会阻止启动）；未设时待初始化期间每次启动生成新码并打印到日志 |
| `KIOKU_MASTER_KEY` | 空 | Base64 编码的 32 字节主密钥（`openssl rand -base64 32`），用于加密托管凭据与上游模型 API Key；未配置时相关加密能力禁用 |
| `KIOKU_MASTER_KEY_PREVIOUS` | 空 | 旧主密钥，仅在主密钥轮换（或恢复轮换前备份）期间配置，同步重封完成后移除 |
| `KIOKU_COOKIE_SECURE` | `true` | 为登录 Cookie 标记 `Secure`（仅 HTTPS 传输，浏览器豁免 `localhost`）；仅局域网纯 HTTP 访问时改为 `false` |
| `KIOKU_TRUSTED_PROXIES` | `0` | Kioku 前方的受信反向代理层数（`0`–`10`），从 `X-Forwarded-For` 右侧提取客户端 IP；直连部署保持 `0` |
| `PORT` | `18920` | HTTP 监听端口 |
| `KIOKU_WEB_DIR` | `apps/web/dist` | 构建后的 Web 控制台静态资源目录；缺失时仅提供 API 服务 |
| `KIOKU_MIGRATIONS_DIR` | `apps/server/migrations` | 数据库迁移文件目录 |

### Compose 与数据库容器环境变量

供 `compose.yaml`、`docker-compose.build.yml` 与 `kioku-postgres` 初始化脚本（`docker/postgres/init/10-kioku.sh`）使用：

| 变量 | 默认值 | 说明 |
|---|---|---|
| `POSTGRES_PASSWORD` | Compose 必填 | `db` 容器的 PostgreSQL 超级用户密码（建议 `openssl rand -hex 24`） |
| `KIOKU_DB_PASSWORD` | Compose 必填 | `kioku` 应用角色密码，由 Compose 拼入 `DATABASE_URL`（建议使用 `openssl rand -hex 24` 纯十六进制字符以免 URL 转义问题）；`kioku-postgres` 首次初始化时还支持可选的 `KIOKU_DB_USER`（`kioku`）与 `KIOKU_DB_NAME`（`kioku`） |
| `KIOKU_BIND` | `0.0.0.0` | 宿主机映射 `18920` 端口的监听地址；位于反向代理后时请设为 `127.0.0.1` |
| `KIOKU_TAG` | `latest` | `compose.yaml` 中 `kioku` 与 `kioku-postgres` 共用的镜像标签 |
