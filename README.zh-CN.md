<p align="right"><a href="README.md">English</a> | 简体中文 | <a href="README.zh-TW.md">繁體中文</a></p>

<p align="center"><img src="apps/web/public/favicon.svg" width="88" alt="Kioku"></p>

<h1 align="center">Kioku · 記憶</h1>

<p align="center"><b>给 Coding Agent 与个人助理的自托管长期记忆和托管凭据服务。</b></p>

<p align="center">
跨终端、跨项目、跨客户端共享同一套扁平记忆库；<br>
按当前设备与场域自动装配上下文，把秘密锁在上下文之外。
</p>

<p align="center">
<a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-2A2B26?style=flat-square" alt="Apache-2.0"></a>
<img src="https://img.shields.io/badge/self--hosted-2_containers-2A2B26?style=flat-square" alt="自托管，两个容器">
<img src="https://img.shields.io/badge/PostgreSQL-pgvector_·_zhparser-2A2B26?style=flat-square&logo=postgresql&logoColor=white" alt="PostgreSQL">
</p>

<p align="center">
<a href="#按需配置模型">按需配置模型</a> ·
<a href="#快速开始">快速开始</a> ·
<a href="#接入">接入</a> ·
<a href="docs/zh-CN/README.md">文档索引</a> ·
<a href="docs/zh-CN/deploy.md">部署与运维</a> ·
<a href="docs/zh-CN/model-selection.md">模型选型</a> ·
<a href="docs/zh-CN/migrate-from-lore.md">从 Lore 迁移</a> ·
<a href="docs/design.md">设计</a> ·
<a href="https://github.com/lonelyman0108/kioku-plugins">插件</a>
</p>

## 核心能力

- **扁平短 ID 与双向双链。** 每条记忆由服务端分配全局唯一、不可变的无歧义 Base30 短 ID（`m-xxxxxx`），无需先编造目录树；正文用 `[[m-xxxxxx]]` 建立双链，召回时沿双链做一跳语境扩散。
- **四维在场引擎（Presence Engine）。** 记忆直接标记 `envs`、`realms`、`projects`、`runtimes` 四维场景标签：会话启动时按当前终端环境自动去冲突编译常驻记忆（全文常驻与目录常驻独立预算），并附带同设备同项目的近期会话摘要；每轮召回融合 1024 维 pgvector 向量语义、PostgreSQL `kioku_zh` 中文分词 BM25（未配置嵌入模型时自动降级纯全文）、场景亲和加减分与一跳双链。
- **服务端静态硬边界与轻量安全审计。** 访问密钥（`api_keys`）独立限定 `allowed_realms`、读写与凭据取值权限，在检索前由服务端硬过滤，而不是靠提示词约束；限定场域的密钥访问凭据时严格执行失败即拒绝（fail-closed）。高频访问与排障日志以结构化 JSON 输出至标准输出（`KIOKU_LOG_LEVEL`），高危凭据读取、认证、访问密钥、备份与模型配置变更同步留痕 90 天并可在管理界面只读回溯。
- **独立加密托管凭据。** 记忆与凭据彻底解耦——记忆正文仅用自然语言记录服务地址、端口与角色（不再使用占位符），秘密统一存入独立键值对凭据库 `credentials`（单条支持最多 32 个命名字段、可选标签 `tags` 与明文派生索引 `uris`/`username`，AES-256-GCM 信封加密）。Agent 通过 `kioku_list_credentials` 发现凭据、`kioku_save_credential` 加密入库，命令行场景优先用 `kioku run` 原子注入子进程环境变量并对输出脱敏；网页登录等场景可在显式授予 `can_reveal_credentials` 的密钥上按需调 `kioku_reveal_credential`（强制审计与限频，且落库 `turn_buffer` 前自动回洗明文）。
- **自动摘要与审阅式整理。** 解耦式多渠道模型库支持 `embedding` / `organize` / `fast` 三路功能选用、完整调用日志与实时费用估算。后台从 `turn.end` 提炼会话摘要，通过定时计划或串行任务队列执行增量整理（`Standard`）、规范整理（`Tidy`）与跨记忆整理（`Cross-Memory`），生成「提炼摘要、合并重复、标记过时、更新内容、规范精简、补全双链、调整常驻」七类建议；不静默篡改记忆，在 **整理** 页确认后按乐观版本校验落库。
- **极简 3+1 管理界面、全局多语言与零外联自托管。** 纸墨零圆角控制台仅设 **记忆 / 整理 / 凭据 / 设置** 四项主导航，支持完整版本历史对比与还原、JSON / Markdown 备份导出（含可选口令加密凭据与[外部 Lore 迁移](docs/zh-CN/migrate-from-lore.md)）以及全栈三语支持（`en`、`zh-CN`、`zh-TW`）；服务端与 PostgreSQL 两个容器，不向第三方请求字体与图标。

## 按需配置模型

Kioku 不强制绑定嵌入或对话模型。零模型即可运行核心记忆与托管凭据服务，后续可随时在 **设置 › 模型库** 按需开启增强项：

| 功能 | 零模型（开箱可用） | 仅嵌入模型 | 仅对话模型 | 嵌入 + 对话 |
|---|:-:|:-:|:-:|:-:|
| 会话启动加载（常驻 / 目录 / 项目索引） | ● | ● | ● | ● |
| 记忆读写、双链扩散与版本历史 | ● | ● | ● | ● |
| 中文全文（`kioku_zh` BM25）与精确子串检索 | ● | ● | ● | ● |
| 结构检查（断链扫描与格式清理） | ● | ● | ● | ● |
| 加密托管凭据与 CLI 注入 | ● | ● | ● | ● |
| 语义与跨语言混合召回 | — | ● | — | ● |
| 随手记归档 | ◐ 手动 | ◐ 语义匹配 | ◐ 全文 + 智能草稿 | ● 智能草稿 |
| 自动会话摘要 | — | — | ● | ● |
| 规范整理（单条与批量） | — | — | ● | ● |
| 增量整理（Standard） | — | — | ◐ 全文近邻 | ● |
| 跨记忆整理（去重 / 对账 / 补链） | — | — | ◐ 基础匹配\* | ● |
| 写入期偏好冲突检测 | — | — | — | ● |

`●` 完整可用 · `◐` 降级可用 · `—` 未启用。  
\* 未启用嵌入模型时，跨记忆整理仍可基于双链、同项目与全文执行对账与补链；全库语义去重与跨会话偏好归纳需启用嵌入模型。  
提示：仅配置 1 个对话模型时，快速任务默认继承整理模型；后续补配嵌入模型会自动为既有记忆建立向量索引，而未配置对话模型期间的会话摘要不会事后追补。对话模型与思考等级（`reasoningEffort`）的实测参考见 [模型选型与思考等级参考指南](docs/zh-CN/model-selection.md)。

## 快速开始

```bash
curl -fsSLO https://raw.githubusercontent.com/lonelyman0108/kioku/main/compose.yaml
curl -fsSL -o .env https://raw.githubusercontent.com/lonelyman0108/kioku/main/.env.example   # 按注释生成密码与主密钥
docker compose up -d
```

打开 `http://127.0.0.1:18920`，输入日志里的初始化码（`docker compose logs kioku`），创建实例账号后按引导配置对话模型与 1024 维嵌入模型（也可先跳过，稍后在 **设置 › 模型库** 补配）。需要局域网 HTTP 访问、HTTPS 反向代理、从源码构建、配置默认语言（`KIOKU_LOCALE`）或主密钥轮换时，先看 [部署与运维](docs/zh-CN/deploy.md)。

## 接入

```bash
npx @kioku-memory/cli
```

不带参数即可进入交互式向导：扫描本机已安装的 Coding Agent，选定后打开浏览器 `/authorize` 页面输入确认码批准，命令行为各工具写好配置，访问密钥明文全程不经过浏览器。

| 平台 | 启动加载 | 每轮召回 | 会话摘要† | 记忆工具 |
|---|:-:|:-:|:-:|:-:|
| Claude Code | ● | ● | ● | MCP |
| Codex | ● | ● | ● | MCP |
| Gemini CLI | ● | ● | ● | MCP |
| Antigravity | ● | ● | ● | MCP |
| OpenCode | ● | ● | ● | MCP |
| pi | ● | ● | ● | MCP |
| DeepSeek Harness | ● | ● | ● | MCP |
| ZCode | ● | ● | ● | MCP |
| Hermes | ● | ● | ● | 原生转发\* |
| OpenClaw | ● | ● | ● | 原生转发\* |
| Hob | ● | ● | ● | 原生转发\* |
| Oh My Pi | ● | ● | ● | 原生转发\* |
| 任意 MCP 客户端 | — | — | — | MCP |

\* `Hermes`、`OpenClaw`、`Hob` 与 `Oh My Pi` 在本地入口下通过插件原生转发 `/v1/mcp` 的至多 11 个工具；其余 8 个平台直接经由 MCP 接入。  
† 需启用对话模型；启动加载、每轮召回（全文与一跳双链）及 MCP 工具均可在零模型下使用。

执行需要凭据的命令时，使用 `kioku run -e VAR=<slug>[#<field>] -- <command>` 在子进程内原子注入并自动脱敏输出。各平台插件与 `kioku` / `kioku run` 命令行维护在 [kioku-plugins](https://github.com/lonelyman0108/kioku-plugins)；MCP 端点为 `/v1/mcp`（Streamable HTTP），按访问密钥权限提供至多 11 个工具：`kioku_boot`、`kioku_search`、`kioku_get`、`kioku_history`、`kioku_browse`、`kioku_create`、`kioku_update`、`kioku_delete`、`kioku_list_credentials`、`kioku_save_credential` 及（可选开启）`kioku_reveal_credential`，完整 HTTP 契约见 `/v1/openapi.json`。

## 多语言支持

Kioku 全栈原生支持 **English（`en`）**、**简体中文（`zh-CN`）** 与 **繁體中文（`zh-TW`）**：

- **Web 控制台：** 自动识别浏览器语言，并可在登录 / 初始化页、用户菜单与 **设置 › 账号与登录设备** 随时切换。
- **服务端、MCP、在场引擎与后台整理：** 单次请求优先遵循 `Accept-Language` 请求头；后台会话摘要抽取、整理提示词以及未带语言头的客户端请求使用实例默认语言（可通过 `KIOKU_LOCALE` 或 **设置 › 账号与登录设备** 配置）。
- **CLI 与平台插件：** 支持 `--lang`、`kioku lang`、`KIOKU_LANG` / `KIOKU_LOCALE` 与 TUI 交互切换，并在请求中附带 `Accept-Language` 与服务端语言保持一致。

## 常见问题

**开始使用 Kioku 前必须配置嵌入模型或对话模型 API Key 吗？**
不需要。常驻加载、中文全文（`kioku_zh` BM25）与精确检索、一跳双链、手动与 MCP 读写、版本历史、结构检查及托管凭据均可零模型直接使用；各配置档位的完整功能状态见 [按需配置模型](#按需配置模型)，初始化时可直接跳过并在 **设置 › 模型库** 随时补配。

**托管凭据的明文会进入 AI Agent 的上下文吗？**
默认不会。记忆正文不存放明文秘密或凭据占位符，`kioku_list_credentials` 也只返回元数据（`slug`、网址、用户名、字段名）。命令行执行时由 `kioku run` 直接将明文注入子进程环境变量并对标准输出/错误脱敏；仅对显式开启 `can_reveal_credentials` 的主力密钥，才允许网页登录或无 shell 助手按需调用 `kioku_reveal_credential`（强制审计与限频），且已知明文在进入 `turn_buffer` 前会自动回洗。

**Kioku 能否完全离线运行，且不依赖第三方静态资源？**
可以。Kioku 仅需两个自托管容器，界面只使用系统字体栈与构建期打包的本地图标，不向第三方请求字体或图标 CDN；如需离线使用语义检索或自动整理，在 **设置 › 模型库** 指向本地 OpenAI 兼容端点即可。

**`kioku` 和 `kioku-plugins` 两个仓库有什么区别？**
`kioku` 是自托管服务端、PostgreSQL 数据库结构、HTTP / MCP 接口与管理界面；[`kioku-plugins`](https://github.com/lonelyman0108/kioku-plugins) 维护 `@kioku-memory/cli`（`kioku` / `kioku run` 命令行）以及 12 个 Agent 平台适配器。

## 开发

```bash
scripts/bootstrap.sh && pnpm install
pnpm dev                      # 后端 18920，管理界面 5173
scripts/check.sh              # 门禁，与 CI 一致
```

| 目录 | 内容 |
|---|---|
| `apps/server` | 后端：Node 22 + Hono + zod-openapi + Drizzle + pg-boss（15 张扁平表） |
| `apps/web` | 管理界面：Vue 3 + Nuxt UI 4（3+1 工作台，由后端托管） |
| `packages/contracts` | 前后端共用的 zod 契约与纯工具函数 |

> **给贡献者：** 提交、PR 与协作规范见 [CONTRIBUTING.md](CONTRIBUTING.md) 与 [AGENTS.md](AGENTS.md)，完整文档索引见 [docs/zh-CN/README.md](docs/zh-CN/README.md)，版本变化见 [CHANGELOG.md](CHANGELOG.md)。

## 社区

欢迎前往 [LINUX DO](https://linux.do) 开源社区交流与反馈。

## 许可证

[Apache-2.0](LICENSE)。部分算法与设计灵感源自 [Lore](https://github.com/FFatTiger/lore)（MIT），声明见 [NOTICE](NOTICE)。
