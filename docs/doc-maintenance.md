# 文档维护与防漂移规范

本文件约定 Kioku 仓库内所有文档的单一事实源归属、命名与语言边界、基于 Git 的防漂移核查方法、计划归档流程，以及与受管脚本和 CI 门禁的联动约束。改动代码影响对外契约、表结构、队列、路由、环境变量或界面规范时，应在同一个 PR 中同步更新对应文档。

## 文档归属与单一事实源矩阵

每类事实只在一个权威位置展开，其余文档仅做一句话摘要并附上相对链接，避免跨文档重复抄写导致漂移。主仓文档只描述 `kioku` 服务端、数据库、管理界面与公开接入协议；CLI 与各 Agent 平台适配器的内部实现细节留在独立的 `kioku-plugins` 仓库。

| 文档 | 语言 | 负责什么（单一事实源） | 不负责什么 |
|---|---|---|---|
| `README.md` / `README.zh-CN.md` / `README.zh-TW.md` | 英文默认 + 简繁三语 1:1 对齐 | 项目定位、核心能力概览、最短 Docker 快速开始、接入入口与支持平台总表、多语言概览、常见问题、开发命令与目录入口 | 完整环境变量参考、反代/轮换排障细节、完整路由清单、内部数据库表结构明细 |
| [docs/README.md](README.md)（`zh-CN/`、`zh-TW/` 三语） | 英文默认 + 子目录简繁三语 1:1 对齐 | 全仓文档导航索引、ADR 状态速查表、目录与命名速览、「按问题找事实源」映射 | 重复书写规范正文或具体操作手册 |
| [docs/deploy.md](deploy.md)（`zh-CN/`、`zh-TW/` 三语） | 英文默认 + 子目录简繁三语 1:1 对齐 | 镜像与源码部署、初始化与数据库/PgBouncer 配置、反代与安全头、默认语言配置、备份恢复、升级回滚、主密钥轮换、完整环境变量表、运维自检 | 仓库 GitHub 平台设置、内部代码架构与表设计 |
| [docs/model-selection.md](model-selection.md)（`zh-CN/`、`zh-TW/` 三语） | 英文默认 + 子目录简繁三语 1:1 对齐 | 模型槽位能力诉求、不同模型档位与 `reasoningEffort` 思考等级的多轮受控评测数据、推荐配置方案与自检清单 | 模型存储加密实现、内部路由与调度源码明细、私有网关地址或非公开中转信息 |
| [docs/migrate-from-lore.md](migrate-from-lore.md)（`zh-CN/`、`zh-TW/` 三语） | 英文默认 + 子目录简繁三语 1:1 对齐 | 从外部 Lore 实例迁入 Kioku 的端到端指南：两步导入（上传/拉取）、字段映射、明文凭据拆分、结构检查、场域标注与客户端切换 | Lore 服务端运维、`kioku-plugins` 适配器内部实现 |
| [docs/setup.md](setup.md) | 英文单语 | GitHub 仓库规则集、Secrets 名称与用途、Actions Runner、镜像仓库、本地集成测试数据库与重建流程 | 面向最终用户的 Docker 部署步骤、任何密钥明文或私有部署信息 |
| [docs/design.md](design.md) | 简体中文 | 总体架构设计、扁平表与迁移演进、在场引擎算法、托管凭据与加密信封、HTTP/MCP 协议、模型库与后台任务、管理界面结构与文案用语规范 | 一次性任务进度清单、部署排障步骤 |
| [docs/doc-maintenance.md](doc-maintenance.md) | 简体中文 | 文档归属边界、目录与命名规范、Git 感知核查命令、归档流程、受管门禁联动规则 | 具体业务功能设计与代码运行细节 |
| `docs/adr/NNNN-<slug>.md` | 简体中文 | 长期架构决策的背景、取舍与状态（生效 / 已被取代）；历史决策正文保持不可变，增量演进指向 `docs/design.md` | 实时更新的逐字段接口与表手册 |
| `docs/plans/YYYY-MM-DD-<slug>.md` | 简体中文 | 单一主题进行中的分阶段任务、临时决策摘要、手动步骤与验证记录（模板见 [docs/plans/template.md](plans/template.md)） | 长期架构规范、已完成后的常驻文档 |
| `docs/archive/`（含 [docs/archive/README.md](archive/README.md)） | 简体中文 | 已完成或已被取代的历史计划快照，仅供回溯上下文 | **绝不作为现行系统事实源** |
| [CONTRIBUTING.md](../CONTRIBUTING.md) | 简体中文 | 人类贡献者的分支策略、提交与 PR 标题规范、门禁清单、受管文件机制与发版流程 | 系统架构细节、Agent 专属避坑列表 |
| [AGENTS.md](../AGENTS.md)（`CLAUDE.md` 仅单行引用） | 简体中文 | Agent 协作必需的约束、禁区、目录约定、界面规范与已知代码陷阱（控制在 300 行内） | 一次性进度（归 `docs/plans/`）、需求/阶段/工单等流程编号 |
| [CHANGELOG.md](../CHANGELOG.md) | 中英双语（英语在前） | 按版本汇总的用户可见变更，供发版流程生成 GitHub Release 说明 | 开发中细碎提交记录 |

## 目录布局与命名规范

### 文件名规范

- **统一使用 ASCII 英文 `kebab-case`**：`docs/` 下的所有文档（含 `docs/adr/`、`docs/plans/`、`docs/archive/plans/`）均采用全小写英文连字符命名，例如 `docs/setup.md`、`docs/doc-maintenance.md`，**禁止新增中文文件名**。
- **大写文件名例外清单**：仅保留 GitHub 与工具链约定的大写文件名——仓库根目录的 `README.md`、`CONTRIBUTING.md`、`AGENTS.md`、`CLAUDE.md`、`CHANGELOG.md`、`LICENSE`、`NOTICE`，以及目录索引 `docs/README.md`、`docs/zh-CN/README.md`、`docs/zh-TW/README.md`、`docs/archive/README.md`。
- **多语言存放与命名**：
  - **根目录 README**：沿用 BCP-47 文件名后缀——默认英文 `README.md`，简体中文 `README.zh-CN.md`，繁体中文 `README.zh-TW.md`（不使用 `_zh`、`_ZH` 等非标准后缀）。
  - **`docs/` 下用户向文档**：采用**语言子目录**——默认英文保留在 `docs/<name>.md`（维持既有固定路径不变），简体中文放 `docs/zh-CN/<name>.md`，繁体中文放 `docs/zh-TW/<name>.md`；三份副本必须在同一 PR 内同步更新，保持标题层级（`#`/`##`/`###`）、表格列/行数与代码块数量 1:1 对齐。
  - **语言切换栏与同语言互链**：每份三语文档第 1 行统一放置 `<p align="right">` 语言切换栏（顺序固定为 `English | 简体中文 | 繁體中文`）；同语言用户文档之间优先互链对应语言版本，避免中文读者点进子页面跳回英文；指向单语文档时在链接旁注明语言（如 `*(in Chinese)*`、`*(英文)*`、`*(簡體中文)*`）。
- **计划文档命名**：新建时直接命名为 `docs/plans/YYYY-MM-DD-<slug>.md`（日期取创建日，`slug` 为简短英文主题）；归档时原名 `git mv` 至 `docs/archive/plans/YYYY-MM-DD-<slug>.md`。
- **ADR 命名**：四位递增序号加英文短横线主题 `docs/adr/NNNN-<slug>.md`（模板为 `docs/adr/0000-template.md`）。

### 中英文分工边界

- **三语 1:1 对齐（`en` 默认 + `zh-CN` + `zh-TW`，面向最终用户）**：根目录 `README`（`README.md` / `README.zh-CN.md` / `README.zh-TW.md`），以及 `docs/` 下全部面向用户的文档（`docs/README.md`、`docs/deploy.md`、`docs/model-selection.md`、`docs/migrate-from-lore.md` 及后续新增用户指南，译文位于 `docs/zh-CN/` 与 `docs/zh-TW/`）。
- **英文单语（面向维护者的平台/CI 配置）**：`docs/setup.md`。
- **中英双语（英语在前，面向发版读者）**：`CHANGELOG.md`。
- **简体中文正文 + 英文文件名（面向内部设计与协作者）**：`docs/design.md`、`docs/doc-maintenance.md`、`docs/adr/`、`docs/plans/`、`docs/archive/`、`CONTRIBUTING.md`、`AGENTS.md`。

### 固定路径约束（不可随意移动或改名）

以下路径已被 Docker 配置、受管钩子、CI 脚本或外部仓库直接引用，非经全局联动修改不得移动或重命名：

- 根目录：`README.md`、`CONTRIBUTING.md`、`AGENTS.md`、`CLAUDE.md`、`CHANGELOG.md`、`LICENSE`、`NOTICE`
- `docs/`：`docs/README.md`、`docs/deploy.md`、`docs/design.md`

## 防漂移事实核查原则（Git 感知）

1. **只写能在当前分支已提交代码中核实的内容**：核查代码事实时优先使用 `git grep` 与 `git ls-files`，不直接用裸 `ls` / `rg` 扫工作区，避免把未追踪草稿、本地临时文件或同级目录中 `kioku-plugins` 仓库的内容误写进主仓文档。
2. **高漂移计数与清单绑定权威代码源**：涉及表数量、迁移、队列、路由、MCP 工具、前端原语与环境变量时，直接对照下表源码核验，不凭记忆沿用旧数字。

| 文档常写事实 | 权威代码源 |
|---|---|
| PostgreSQL 扁平表清单与数量 | `apps/server/src/db/schema.ts` |
| 数据库迁移基线与清单 | `apps/server/migrations/meta/_journal.json` |
| pg-boss 后台任务队列与定时规则 | `apps/server/src/jobs/queue.ts` |
| HTTP 路由模块与 OpenAPI 契约 | `apps/server/src/app.ts`、`apps/server/src/routes/*.ts`、`packages/contracts/src/` |
| MCP 工具清单 | `apps/server/src/mcp/server.ts` |
| 托管凭据模型、信封 AAD 与解析逻辑 | `apps/server/src/credential/service.ts`、`apps/server/src/models/store.ts` |
| 运行时环境变量与部署配置 | `apps/server/src/config.ts`、`apps/server/src/dataDir.ts`、`apps/server/src/i18n/store.ts`、`apps/server/src/cli/common.ts`、`compose.yaml`、`.env.example` |
| 管理界面路由、页面与基础 UI 原语 | `apps/web/src/routes.ts`、`apps/web/src/pages/`、`apps/web/src/components/ui/` |
| 全局多语言、色板与文案禁用词门禁 | `packages/contracts/src/i18n.ts`、`apps/server/src/i18n/`、`apps/web/src/i18n/`、`apps/web/src/__tests__/copyRules.test.ts`、`apps/web/src/__tests__/tokens.test.ts` |

3. **以生成器源码而非自动生成产物为准**：OpenAPI 契约核查 `apps/server/src/routes/*.ts` 与 `packages/contracts/src/`；前端组件与组合式函数核查源码而非构建生成的 `auto-imports.d.ts`、`components.d.ts` 或 `dist/` 产物。
4. **废弃概念直接删干净**：已移除的功能、表、路由、旧架构术语或外部依赖直接从现行文档删除，不在现行文档中保留「曾经是 / 以前叫 / 已下线」的历史包袱；架构变迁原因留在 `docs/adr/` 与 `docs/archive/`。
5. **严禁从归档文档回抄事实**：阅读 `docs/archive/` 仅用于理解历史上下文；若需将其中任何结论写回现行文档，必须先对照当前分支已提交代码重新验证。
6. **不写私有部署信息**：仓库公开，文档与示例一律使用 `example.com`、`127.0.0.1` 等占位值，禁止出现内网地址、自建域名、真实账号或邮箱。

## 计划与文档归档流程

1. **新建计划**：复制 [docs/plans/template.md](plans/template.md)，以创建日期命名为 `docs/plans/YYYY-MM-DD-<slug>.md`（ASCII 英文 `kebab-case`）。
2. **持续推进**：在计划文档内持续勾选任务、记录临时决策与验证结果；沉淀出长期有效的架构决策时，另建 `docs/adr/NNNN-<slug>.md` 并在计划中链接过去。
3. **添加归档头**：主题全部合入主干或被新架构取代后，在文件**第 1 行**（`#` 标题之前）插入统一归档标注：
   ```markdown
   > 归档于 YYYY-MM-DD（已完成）：相关改动已合入主干（PR #NNN / vX.Y.Z），现行设计见 [docs/design.md](../../design.md)。
   ```
   或（被取代时）：
   ```markdown
   > 归档于 YYYY-MM-DD（已取代）：已被新架构取代，现行设计见 [docs/design.md](../../design.md) 与 [ADR 0004](../../adr/0004-flat-single-owner-v2.md)。
   ```
4. **保留历史迁移**：执行 `git mv docs/plans/YYYY-MM-DD-<slug>.md docs/archive/plans/`（保持原文件名不变）。
5. **修正相对路径并登记**：因目录加深一层（从 `docs/plans/` 变为 `docs/archive/plans/`），检查并更新文件内所有相对 Markdown 链接（例如 `../design.md` 改为 `../../design.md`），最后在 [docs/archive/README.md](archive/README.md) 对应分组登记一行索引。

## 受管文件与门禁联动

修改文档与根目录说明文件时，需要了解以下仓库自动化门禁的行为边界：

- **`scripts/lint/comments.sh`（配置见 `scripts/lint/comments.conf`）**：默认排除 `docs/*`、`CHANGELOG.md` 与 `pnpm-lock.yaml`，但**主动扫描 `AGENTS.md`、`*/AGENTS.md` 与 `CLAUDE.md`**。凡是写入 `AGENTS.md` 的内容，不得包含需求号、阶段号、章节号（`§`）、工单号（`#123`）、无小数点的迭代版本标记（如 `v1`、`v2`）等流程编号，必须直接陈述规则本身。
- **`scripts/ci/changed-kind.sh`**：当 PR 仅改动 `docs/*`、根目录 `*.md`、`LICENSE*`、`.github/ISSUE_TEMPLATE/*` 或 `.gitea/ISSUE_TEMPLATE/*` 时，输出 `code=false`，CI 仅执行 `scripts/check.sh --quick`；**若在 `docs/` 以外的子目录里新增或修改 `.md` 文件（例如 `apps/server/notes.md`），脚本会判定 `code=true` 并触发完整构建与测试门禁**。
- **`scripts/ci/release-page.sh` 与 `cliff.toml`**：发版脚本硬编码读取根目录 `CHANGELOG.md` 下的 `## [<version>]` 小节，必须保持文件名与一级版本标题格式稳定。
- **`.githooks/` 与 `scripts/ci/*.sh` 受管文件**：顶部注释与报错信息直接指向 `CONTRIBUTING.md` 的「受管文件」「提交规范」章节，不得移动根目录 `CONTRIBUTING.md`。
- **`.prettierignore`**：全局忽略 `*.md`，Markdown 排版与链接正确性不经 Prettier 格式化，须靠自检命令把关。
- **前端文案与令牌测试**：`apps/web/src/__tests__/copyRules.test.ts` 与 `tokens.test.ts` 仅扫描 `apps/web/src` 与 `packages/contracts/src`，不扫描 `docs/*.md`；但增改界面禁用词或产品用语时，必须同步更新 `docs/design.md`「界面用语」与对应单测。

## 一键自检清单与命令片段

### 提交前文档自检清单

- [ ] **单一事实源**：新增或改动的事实写在对应权威文档，未在多份文档间复制粘贴同一套明细。
- [ ] **已提交代码核实**：所有表数、迁移、队列、路由、MCP 工具、UI 原语与环境变量均已用下方 `git` 命令核对。
- [ ] **三语用户文档 1:1 对齐**：改动任意三语文档（`README*` 或 `docs/{README,deploy,model-selection,migrate-from-lore}.md` 等）时，同步更新 `en` / `zh-CN` / `zh-TW` 三份副本，顶部带语言切换栏、同语言互链完整，并跑下方「三语文档成套性与结构对齐校验」脚本确认 0 报错；根 README 保持纸墨克制风格（单色 `#2A2B26` `flat-square` 徽章、`##` 标题不加 emoji）。
- [ ] **命名与归档合规**：`docs/` 下无中文文件名；已归档计划首行带归档标注且已登记到 [docs/archive/README.md](archive/README.md)。
- [ ] **相对链接全通**：所有 Markdown 相对路径均指向真实存在的文件，且无私有部署信息。
- [ ] **门禁通过**：已运行 `scripts/check.sh --quick`（若同时改了 `AGENTS.md` 或代码/配置，确认 `scripts/lint/comments.sh` 零报错；改了代码或配置时跑完整 `scripts/check.sh`）。

### Git 感知代码事实核查片段

```bash
# 1. 核对数据库表与迁移清单
git grep -E 'pgTable\(' apps/server/src/db/schema.ts
git grep '"tag":' apps/server/migrations/meta/_journal.json

# 2. 核对 pg-boss 队列与 MCP 工具
git grep 'ensureQueue(' apps/server/src/jobs/queue.ts
git grep -A1 'server\.registerTool(' apps/server/src/mcp/server.ts

# 3. 核对后端路由模块、前端页面与基础 UI 原语
git ls-files apps/server/src/routes/ | grep -v '__tests__'
git ls-files 'apps/web/src/pages/*.vue'
git ls-files 'apps/web/src/components/ui/*.vue'

# 4. 核对运行时环境变量解析点（兼查通过 env 参数读取的 config.ts / dataDir.ts / i18n/store.ts）
git grep -n 'process\.env' apps/server/src/
git grep -n 'env\.' apps/server/src/config.ts apps/server/src/dataDir.ts apps/server/src/i18n/store.ts
```

### 全仓 Markdown 相对链接校验片段

在仓库根目录执行，扫描所有已追踪及工作区内的现行 Markdown 文件，检查站内相对链接目标是否存在（自动跳过代码块、外部链接、页内锚点以及 ADR 模板中的占位示例）：

```bash
node -e '
const fs = require("fs");
const path = require("path");
const { execSync } = require("child_process");

const files = execSync("git ls-files --cached --others --exclude-standard \"*.md\"", { encoding: "utf8" })
  .trim().split("\n").filter(Boolean);

let broken = 0;
for (const file of files) {
  if (!fs.existsSync(file)) continue;
  const lines = fs.readFileSync(file, "utf8").split("\n");
  let inFence = false;
  lines.forEach((rawLine, idx) => {
    if (/^\s*```/.test(rawLine)) { inFence = !inFence; return; }
    if (inFence) return;
    const line = rawLine.replace(/`[^`]*`/g, "");
    const re = /(?:!?\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)|(?:href|src)="([^"]+)")/g;
    let m;
    while ((m = re.exec(line)) !== null) {
      const target = m[1] || m[2];
      if (!target || /^(https?:|mailto:|#|<)/.test(target)) continue;
      if (file === "docs/adr/0000-template.md" && target === "NNNN-xxx.md") continue;
      const relPath = target.split("#")[0].split("?")[0];
      if (!relPath) continue;
      const resolved = path.resolve(path.dirname(file), relPath);
      if (!fs.existsSync(resolved)) {
        console.error(`${file}:${idx + 1} -> ${target} (not found: ${path.relative(process.cwd(), resolved)})`);
        broken++;
      }
    }
  });
}
if (broken > 0) process.exit(1);
console.log(`OK: checked ${files.length} markdown files, 0 broken relative links.`);
'
```

### 三语文档成套性与结构对齐校验片段

校验根 `README` 与 `docs/zh-CN/`、`docs/zh-TW/` 下所有三语文档组：（1）`en`、`zh-CN`、`zh-TW` 三份齐全且无孤立译文；（2）首行均包含 `<p align="right">` 语言切换栏；（3）代码块数量与各级标题层级序列（`#`–`######`）三语 1:1 一致：

```bash
node -e '
const fs = require("fs");
const path = require("path");

const zhCnFiles = fs.existsSync("docs/zh-CN")
  ? fs.readdirSync("docs/zh-CN").filter((f) => f.endsWith(".md"))
  : [];
const zhTwFiles = fs.existsSync("docs/zh-TW")
  ? fs.readdirSync("docs/zh-TW").filter((f) => f.endsWith(".md"))
  : [];
const docNames = [...new Set([...zhCnFiles, ...zhTwFiles])].sort();

const groups = [
  { name: "README.md", files: ["README.md", "README.zh-CN.md", "README.zh-TW.md"] },
  ...docNames.map((f) => ({
    name: `docs/${f}`,
    files: [`docs/${f}`, `docs/zh-CN/${f}`, `docs/zh-TW/${f}`],
  })),
];

function analyze(file) {
  const lines = fs.readFileSync(file, "utf8").split(/\r?\n/);
  const firstLine = (lines[0] || "").trim();
  const hasSwitcher = firstLine.startsWith("<p align=\"right\">") && firstLine.endsWith("</p>");
  let inFence = false;
  let fences = 0;
  const headings = [];
  for (const line of lines) {
    if (/^\s*```/.test(line)) {
      if (!inFence) fences++;
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const m = /^(#{1,6})\s+/.exec(line);
    if (m) headings.push(m[1].length);
  }
  return { hasSwitcher, fences, headings: headings.join(",") };
}

let errors = 0;
for (const group of groups) {
  const missing = group.files.filter((f) => !fs.existsSync(f));
  if (missing.length) {
    console.error(`[missing] ${group.name}: ${missing.join(", ")}`);
    errors++;
    continue;
  }
  const [en, cn, tw] = group.files.map(analyze);
  for (const [idx, stats] of [en, cn, tw].entries()) {
    if (!stats.hasSwitcher) {
      console.error(`[switcher] ${group.files[idx]}: missing <p align="right"> language bar on line 1`);
      errors++;
    }
  }
  if (en.headings !== cn.headings || en.headings !== tw.headings) {
    console.error(`[headings] ${group.name}: en=[${en.headings}] zh-CN=[${cn.headings}] zh-TW=[${tw.headings}]`);
    errors++;
  }
  if (en.fences !== cn.fences || en.fences !== tw.fences) {
    console.error(`[fences] ${group.name}: en=${en.fences} zh-CN=${cn.fences} zh-TW=${tw.fences}`);
    errors++;
  }
}
if (errors > 0) process.exit(1);
console.log(`OK: checked ${groups.length} trilingual doc groups, 0 parity issues.`);
'
```
