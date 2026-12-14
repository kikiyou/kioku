<p align="right"><a href="../README.md">English</a> | <a href="../zh-CN/README.md">简体中文</a> | 繁體中文</p>

# 文件索引

## 面向使用者的文件（三語 1:1 對齊）

| 文件 | 說明 |
|---|---|
| [../../README.zh-TW.md](../../README.zh-TW.md) | 專案概覽、核心能力、快速開始、用戶端接入、常見問題與開發入口（[English](../../README.md) · [简体中文](../../README.zh-CN.md)） |
| [deploy.md](deploy.md) | 部署與維運：Docker 映像、原始碼建置、反向代理、資料庫與 PgBouncer、語言設定（`KIOKU_LOCALE`）、結構化日誌（`KIOKU_LOG_LEVEL`）、模型設定、備份與遷移、升級回滾、主金鑰輪換與完整環境變數表（[English](../deploy.md) · [简体中文](../zh-CN/deploy.md)） |
| [model-selection.md](model-selection.md) | 模型選型與思考等級參考：`embedding`/`fast`/`organize` 三槽能力訴求、多模型與不同思考等級（`reasoningEffort`）的多輪量化評測、推薦設定方案與核驗清單（[English](../model-selection.md) · [简体中文](../zh-CN/model-selection.md)） |
| [migrate-from-lore.md](migrate-from-lore.md) | 從 Lore 遷移至 Kioku 完整指南：檔案上傳或網址拉取兩步驟匯入、欄位與常駐對應、明文密鑰拆入託管憑證、零模型結構檢查、場域標註與用戶端切換（[English](../migrate-from-lore.md) · [简体中文](../zh-CN/migrate-from-lore.md)） |
| [../setup.md](../setup.md) | 儲存庫與 GitHub 平台設定、Secrets、Runner、容器映像倉庫、本機整合測試資料庫與重建流程 *(英文)* |

## 內部架構、治理與計畫文件（簡體中文）

> 註：內部架構設計、文件維護規範、架構決策紀錄（ADR）、進行中計畫、歷史歸檔以及貢獻者 / Agent 協作規範皆以簡體中文正文搭配 ASCII 英文檔名維護。

| 文件 | 說明 |
|---|---|
| [../design.md](../design.md) | 總體架構與設計規範：15 張扁平資料表、在場引擎、託管憑證、結構化日誌與安全稽核、解耦模型庫與用量統計、接入協定及介面文案規範 *(簡體中文)* |
| [../doc-maintenance.md](../doc-maintenance.md) | 文件歸屬矩陣、三語子目錄與命名規範、Git 感知防漂移核查、計畫歸檔流程及門禁聯動規則 *(簡體中文)* |
| [../plans/template.md](../plans/template.md) | 計畫文件範本：新建工作流時複製至 `docs/plans/YYYY-MM-DD-<slug>.md` 追蹤進度 *(簡體中文)* |
| [../adr/0000-template.md](../adr/0000-template.md) | 長期架構決策紀錄（ADR）範本，篇幅控制在一畫面內 *(簡體中文)* |
| [../archive/README.md](../archive/README.md) | 已完成與已取代歷史計畫的時間線索引（僅供回溯上下文，不作現行事實源） *(簡體中文)* |

## 架構決策紀錄（ADR）

| ADR | 決策摘要 | 狀態 |
|---|---|---|
| [0001](../adr/0001-circles-and-lens-isolation.md) | 以記憶圈與透鏡存取金鑰取代孤島空間 *(簡體中文)* | 已由 [0004](../adr/0004-flat-single-owner-v2.md) 部分取代（保留靜態 `allowed_realms` 硬邊界） |
| [0002](../adr/0002-short-id-variants-and-links.md) | 以短 ID、多變體與 Wiki 雙鏈取代階層 URI 樹 *(簡體中文)* | 已由 [0004](../adr/0004-flat-single-owner-v2.md) 部分取代（保留 Base30 短 ID 與 `[[m-xxxxxx]]` 雙鏈） |
| [0003](../adr/0003-faceted-presence-engine.md) | 多維場景標籤與在場引擎啟動/召回演算法 *(簡體中文)* | 已由 [0004](../adr/0004-flat-single-owner-v2.md) 部分取代（保留四維場景標籤與核心在場引擎） |
| [0004](../adr/0004-flat-single-owner-v2.md) | 收攏為扁平單人長期記憶與託管憑證架構 *(簡體中文)* | **生效**（2026-11-24；後續增量演進見 [design.md](../design.md)） |

## 目錄與命名規範

完整歸屬矩陣、三語校驗指令碼、Git 感知核查指令與門禁聯動規則見 [doc-maintenance.md](../doc-maintenance.md) *(簡體中文)*。

| 類別 | 位置 | 語言與命名規則 |
|---|---|---|
| 面向使用者的文件 | `README*.md`、`docs/{README,deploy,model-selection,migrate-from-lore}.md`、`docs/zh-CN/`、`docs/zh-TW/` | 三語 1:1 對齊（`en` 預設 + `zh-CN` + `zh-TW`）；根 README 使用 BCP-47 後綴，`docs/` 下譯文放語言子目錄 |
| 平台維運設定 | `docs/setup.md` | 英文單語，全小寫 ASCII `kebab-case` |
| 發版紀錄 | `CHANGELOG.md` | 中英雙語（英語在前），遵循根目錄大寫慣例 |
| 內部工程文件 | `docs/design.md`、`docs/doc-maintenance.md`、`CONTRIBUTING.md`、`AGENTS.md` | 簡體中文正文；`docs/` 下統一小寫 ASCII `kebab-case`（大寫僅保留給根目錄慣例與 `README.md`） |
| 活躍計畫文件 | `docs/plans/YYYY-MM-DD-<slug>.md` | 簡體中文正文，從 [`plans/template.md`](../plans/template.md) 複製並採用 ASCII 英文 `kebab-case` 命名 |
| 歸檔計畫文件 | `docs/archive/plans/YYYY-MM-DD-<slug>.md` | 使用 `git mv` 移入並補上首行歸檔標註，登記至 [`archive/README.md`](../archive/README.md) |
| 架構決策紀錄 | `docs/adr/NNNN-<slug>.md` | 簡體中文正文，四位遞增編號加 ASCII 英文 `kebab-case` 檔名 |

## 依問題找事實源

| 問題 | 權威事實源 |
|---|---|
| Kioku 是什麼？如何最快跑起來？ | [`README.zh-TW.md`](../../README.zh-TW.md)（[English](../../README.md) · [简体中文](../../README.zh-CN.md)） |
| 如何部署、設定、備份、升級或輪換主金鑰？ | [`docs/zh-TW/deploy.md`](deploy.md)（[English](../deploy.md) · [简体中文](../zh-CN/deploy.md)） |
| 應該選擇什麼對話/嵌入模型以及多高的思考等級（`reasoningEffort`）？ | [`docs/zh-TW/model-selection.md`](model-selection.md)（[English](../model-selection.md) · [简体中文](../zh-CN/model-selection.md)） |
| 如何從 Lore 遷移至 Kioku？ | [`docs/zh-TW/migrate-from-lore.md`](migrate-from-lore.md)（[English](../migrate-from-lore.md) · [简体中文](../zh-CN/migrate-from-lore.md)） |
| GitHub 儲存庫規則集、Secrets、Runner 與映像倉如何設定？ | [`docs/setup.md`](../setup.md) *(英文)* |
| 文件如何歸屬、防漂移核查與歸檔？ | [`docs/doc-maintenance.md`](../doc-maintenance.md) *(簡體中文)* |
| 貢獻者如何提交、開 PR 與發布版本？ | [`CONTRIBUTING.md`](../../CONTRIBUTING.md) *(簡體中文)* |
| Agent 在本倉的協作規則、禁區與已知陷阱是什麼？ | [`AGENTS.md`](../../AGENTS.md)（`CLAUDE.md` 僅單行參照） *(簡體中文)* |
| 系統的總體設計與協定是什麼？ | [`docs/design.md`](../design.md) *(簡體中文)* |
| 某項長期架構決策的背景與取捨是什麼？ | [`docs/adr/`](../adr/0004-flat-single-owner-v2.md)（`NNNN-*.md`） *(簡體中文)* |
| 進行中的計畫與歷史已完成計畫在哪裡？ | [`docs/plans/template.md`](../plans/template.md) 與 [`docs/archive/README.md`](../archive/README.md) *(簡體中文)* |
| 每個版本異動了什麼？ | [`CHANGELOG.md`](../../CHANGELOG.md) *(中英雙語)* 與 GitHub Releases |
