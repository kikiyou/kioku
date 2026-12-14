<p align="right"><a href="../README.md">English</a> | 简体中文 | <a href="../zh-TW/README.md">繁體中文</a></p>

# 文档索引

## 面向用户的文档（三语 1:1 对齐）

| 文档 | 说明 |
|---|---|
| [../../README.zh-CN.md](../../README.zh-CN.md) | 项目概览、核心能力、快速开始、客户端接入、常见问题与开发入口（[English](../../README.md) · [繁體中文](../../README.zh-TW.md)） |
| [deploy.md](deploy.md) | 部署与运维：Docker 镜像、源码构建、反向代理、数据库与 PgBouncer、语言设置（`KIOKU_LOCALE`）、结构化日志（`KIOKU_LOG_LEVEL`）、模型配置、备份与迁移、升级回滚、主密钥轮换与完整环境变量表（[English](../deploy.md) · [繁體中文](../zh-TW/deploy.md)） |
| [model-selection.md](model-selection.md) | 模型选型与思考等级参考：`embedding`/`fast`/`organize` 三槽能力诉求、多模型与不同思考等级（`reasoningEffort`）的多轮量化评测、推荐配置方案与核验清单（[English](../model-selection.md) · [繁體中文](../zh-TW/model-selection.md)） |
| [migrate-from-lore.md](migrate-from-lore.md) | 从 Lore 迁移到 Kioku 完整指南：文件上传或 URL 拉取两步导入、字段与常驻映射、明文密钥拆入托管凭据、零模型结构检查、场域标注与客户端切换（[English](../migrate-from-lore.md) · [繁體中文](../zh-TW/migrate-from-lore.md)） |
| [../setup.md](../setup.md) | 仓库与 GitHub 平台设置、Secrets、Runner、容器镜像仓库、本地集成测试数据库与重建流程 *(英文)* |

## 内部架构、治理与计划文档（简体中文）

> 注：内部架构设计、文档维护规范、架构决策记录（ADR）、进行中计划、历史归档以及贡献者 / Agent 协作规范均以简体中文正文搭配 ASCII 英文文件名维护。

| 文档 | 说明 |
|---|---|
| [../design.md](../design.md) | 总体架构与设计规范：15 张扁平表、在场引擎、托管凭据、结构化日志与安全审计、解耦模型库与用量统计、接入协议及界面文案规范 |
| [../doc-maintenance.md](../doc-maintenance.md) | 文档归属矩阵、三语子目录与命名规范、Git 感知防漂移核查、计划归档流程及门禁联动规则 |
| [../plans/template.md](../plans/template.md) | 计划文档模板：新建工作流时复制到 `docs/plans/YYYY-MM-DD-<slug>.md` 跟踪进度 |
| [../adr/0000-template.md](../adr/0000-template.md) | 长期架构决策记录（ADR）模板，篇幅控制在一屏内 |
| [../archive/README.md](../archive/README.md) | 已完成与已取代历史计划的时间线索引（仅供回溯上下文，不作现行事实源） |

## 架构决策记录（ADR）

| ADR | 决策摘要 | 状态 |
|---|---|---|
| [0001](../adr/0001-circles-and-lens-isolation.md) | 以记忆圈与透镜访问密钥取代孤岛空间 | 已由 [0004](../adr/0004-flat-single-owner-v2.md) 部分取代（保留静态 `allowed_realms` 硬边界） |
| [0002](../adr/0002-short-id-variants-and-links.md) | 以短 ID、多变体与 Wiki 双链取代层级 URI 树 | 已由 [0004](../adr/0004-flat-single-owner-v2.md) 部分取代（保留 Base30 短 ID 与 `[[m-xxxxxx]]` 双链） |
| [0003](../adr/0003-faceted-presence-engine.md) | 多维场景标签与在场引擎启动/召回算法 | 已由 [0004](../adr/0004-flat-single-owner-v2.md) 部分取代（保留四维场景标签与核心在场引擎） |
| [0004](../adr/0004-flat-single-owner-v2.md) | 收拢为扁平单人长期记忆与托管凭据架构 | **生效**（2026-11-24；后续增量演进见 [design.md](../design.md)） |

## 目录与命名规范

完整归属矩阵、三语校验脚本、Git 感知核查命令与门禁联动规则见 [doc-maintenance.md](../doc-maintenance.md)。

| 类别 | 位置 | 语言与命名规则 |
|---|---|---|
| 面向用户的文档 | `README*.md`、`docs/{README,deploy,model-selection,migrate-from-lore}.md`、`docs/zh-CN/`、`docs/zh-TW/` | 三语 1:1 对齐（`en` 默认 + `zh-CN` + `zh-TW`）；根 README 用 BCP-47 后缀，`docs/` 下译文放语言子目录 |
| 平台运维配置 | `docs/setup.md` | 英文单语，全小写 ASCII `kebab-case` |
| 发版日志 | `CHANGELOG.md` | 中英双语（英语在前），遵循根目录大写惯例 |
| 内部工程文档 | `docs/design.md`、`docs/doc-maintenance.md`、`CONTRIBUTING.md`、`AGENTS.md` | 简体中文正文；`docs/` 下统一小写 ASCII `kebab-case`（大写仅保留给根目录惯例与 `README.md`） |
| 活跃计划文档 | `docs/plans/YYYY-MM-DD-<slug>.md` | 简体中文正文，从 [`plans/template.md`](../plans/template.md) 复制并采用 ASCII 英文 `kebab-case` 命名 |
| 归档计划文档 | `docs/archive/plans/YYYY-MM-DD-<slug>.md` | 使用 `git mv` 移入并补充首行归档头，登记到 [`archive/README.md`](../archive/README.md) |
| 架构决策记录 | `docs/adr/NNNN-<slug>.md` | 简体中文正文，四位递增编号加 ASCII 英文 `kebab-case` 文件名 |

## 按问题找事实源

| 问题 | 权威事实源 |
|---|---|
| Kioku 是什么？如何最快跑起来？ | [`README.zh-CN.md`](../../README.zh-CN.md)（[English](../../README.md) · [繁體中文](../../README.zh-TW.md)） |
| 如何部署、配置、备份、升级或轮换主密钥？ | [`docs/zh-CN/deploy.md`](deploy.md)（[English](../deploy.md) · [繁體中文](../zh-TW/deploy.md)） |
| 应该选择什么对话/嵌入模型以及多高的思考等级（`reasoningEffort`）？ | [`docs/zh-CN/model-selection.md`](model-selection.md)（[English](../model-selection.md) · [繁體中文](../zh-TW/model-selection.md)） |
| 如何从 Lore 迁移到 Kioku？ | [`docs/zh-CN/migrate-from-lore.md`](migrate-from-lore.md)（[English](../migrate-from-lore.md) · [繁體中文](../zh-TW/migrate-from-lore.md)） |
| GitHub 仓库规则集、Secrets、Runner 与镜像仓如何配置？ | [`docs/setup.md`](../setup.md) *(英文)* |
| 文档如何归属、防漂移核查与归档？ | [`docs/doc-maintenance.md`](../doc-maintenance.md) |
| 贡献者如何提交、开 PR 与发布版本？ | [`CONTRIBUTING.md`](../../CONTRIBUTING.md) |
| Agent 在本仓的协作规则、禁区与已知陷阱是什么？ | [`AGENTS.md`](../../AGENTS.md)（`CLAUDE.md` 仅单行引用） |
| 系统的总体设计与协议是什么？ | [`docs/design.md`](../design.md) |
| 某项长期架构决策的背景与取舍是什么？ | [`docs/adr/`](../adr/0004-flat-single-owner-v2.md)（`NNNN-*.md`） |
| 进行中的计划与历史已完成计划在哪里？ | [`docs/plans/template.md`](../plans/template.md) 与 [`docs/archive/README.md`](../archive/README.md) |
| 每个版本改动了什么？ | [`CHANGELOG.md`](../../CHANGELOG.md) *(中英双语)* 与 GitHub Releases |
