<p align="right"><a href="README.md">English</a> | <a href="README.zh-CN.md">简体中文</a> | 繁體中文</p>

<p align="center"><img src="apps/web/public/favicon.svg" width="88" alt="Kioku"></p>

<h1 align="center">Kioku · 記憶</h1>

<p align="center"><b>專為 Coding Agent 與個人助理打造的自託管長期記憶與託管憑證服務。</b></p>

<p align="center">
跨終端、跨專案、跨用戶端共用同一套扁平記憶庫；<br>
依目前裝置與場域自動組裝上下文，將機密鎖在上下文之外。
</p>

<p align="center">
<a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-2A2B26?style=flat-square" alt="Apache-2.0"></a>
<img src="https://img.shields.io/badge/self--hosted-2_containers-2A2B26?style=flat-square" alt="自託管，兩個容器">
<img src="https://img.shields.io/badge/PostgreSQL-pgvector_·_zhparser-2A2B26?style=flat-square&logo=postgresql&logoColor=white" alt="PostgreSQL">
</p>

<p align="center">
<a href="#按需設定模型">按需設定模型</a> ·
<a href="#快速開始">快速開始</a> ·
<a href="#接入">接入</a> ·
<a href="docs/zh-TW/README.md">文件索引</a> ·
<a href="docs/zh-TW/deploy.md">部署與維運</a> ·
<a href="docs/zh-TW/model-selection.md">模型選型</a> ·
<a href="docs/zh-TW/migrate-from-lore.md">從 Lore 遷移</a> ·
<a href="docs/design.md">設計</a> ·
<a href="https://github.com/lonelyman0108/kioku-plugins">外掛</a>
</p>

## 核心能力

- **扁平短 ID 與雙向雙鏈。** 每條記憶皆由伺服器分配全域唯一、不可變的無歧義 Base30 短 ID（`m-xxxxxx`），無須預先規劃資料夾階層；正文使用 `[[m-xxxxxx]]` 建立雙鏈，召回時沿雙鏈進行一跳語境擴散。
- **四維在場引擎（Presence Engine）。** 記憶直接標註 `envs`、`realms`、`projects`、`runtimes` 四維場景標籤：工作階段啟動時依目前終端環境自動去衝突編譯常駐記憶（全文常駐與目錄常駐各自獨立預算），並附上同裝置同專案的近期工作階段摘要；每輪召回融合 1024 維 pgvector 向量語意、PostgreSQL `kioku_zh` 中文分詞 BM25（未設定嵌入模型時自動降級為純全文檢索）、場景親和加減分與一跳雙鏈。
- **伺服器端靜態硬邊界與輕量安全稽核。** 存取金鑰（`api_keys`）獨立限定 `allowed_realms`、讀寫與憑證取值權限，於檢索前由伺服器強制過濾，而非依賴提示詞約束；限定場域的金鑰存取憑證時嚴格執行失敗即拒絕（fail-closed）。高頻存取與排障日誌以結構化 JSON 輸出至標準輸出（`KIOKU_LOG_LEVEL`），高危憑證讀取、認證、存取金鑰、備份與模型設定變更同步留痕 90 天並可於管理介面唯讀回溯。
- **獨立加密託管憑證。** 記憶與憑證徹底解耦——記憶正文僅以自然語言記錄服務位址、連接埠與角色（不再使用預留位置），秘密統一存入獨立鍵值對憑證庫 `credentials`（單條支援最多 32 個命名欄位、可選標籤 `tags` 與明文派生索引 `uris`/`username`，AES-256-GCM 信封加密）。Agent 透過 `kioku_list_credentials` 發現憑證、`kioku_save_credential` 加密入庫，命令列場景優先以 `kioku run` 原子注入子程序環境變數並對輸出遮罩去敏；網頁登入等場景可在明確授予 `can_reveal_credentials` 的金鑰上按需呼叫 `kioku_reveal_credential`（強制稽核與限頻，且落庫 `turn_buffer` 前自動回洗明文）。
- **自動摘要與審閱式整理。** 解耦式多通道模型庫支援 `embedding` / `organize` / `fast` 三路功能選用、完整呼叫紀錄與即時費用估算。背景任務從 `turn.end` 提煉工作階段摘要，透過排程計畫或循序任務佇列執行增量整理（`Standard`）、規範整理（`Tidy`）與跨記憶整理（`Cross-Memory`），產出「提煉摘要、合併重複、標記過時、更新內容、規範精簡、補全雙鏈、調整常駐」七類待確認建議；不會靜默竄改記憶，於 **整理** 頁確認後依樂觀版本校驗寫入。
- **極簡 3+1 管理介面、全域多語言與零外聯自託管。** 紙墨零圓角控制台僅設 **記憶 / 整理 / 憑證 / 設定** 四項主導覽，支援完整版本歷史比對與還原、JSON / Markdown 備份匯出（含可選口令加密憑證與[外部 Lore 遷移](docs/zh-TW/migrate-from-lore.md)）以及全端三語支援（`en`、`zh-CN`、`zh-TW`）；伺服器與 PostgreSQL 兩個容器，不向第三方請求字型與圖示。

## 按需設定模型

Kioku 不強制綁定嵌入或對話模型。零模型即可運作核心記憶與託管憑證服務，日後可隨時於 **設定 › 模型庫** 按需啟用進階項目：

| 功能 | 零模型（開箱可用） | 僅嵌入模型 | 僅對話模型 | 嵌入 + 對話 |
|---|:-:|:-:|:-:|:-:|
| 工作階段啟動載入（常駐 / 目錄 / 專案索引） | ● | ● | ● | ● |
| 記憶讀寫、雙鏈擴散與版本歷史 | ● | ● | ● | ● |
| 中文全文（`kioku_zh` BM25）與精確子字串檢索 | ● | ● | ● | ● |
| 結構檢查（斷鏈掃描與格式清理） | ● | ● | ● | ● |
| 加密託管憑證與 CLI 注入 | ● | ● | ● | ● |
| 語意與跨語言混合召回 | — | ● | — | ● |
| 隨手記歸檔 | ◐ 手動 | ◐ 語意比對 | ◐ 全文 + 智慧草稿 | ● 智慧草稿 |
| 自動工作階段摘要 | — | — | ● | ● |
| 規範整理（單條與批次） | — | — | ● | ● |
| 增量整理（Standard） | — | — | ◐ 全文近鄰 | ● |
| 跨記憶整理（去重 / 對帳 / 補鏈） | — | — | ◐ 基礎比對\* | ● |
| 寫入期偏好衝突偵測 | — | — | — | ● |

`●` 完整可用 · `◐` 降級可用 · `—` 未啟用。  
\* 未啟用嵌入模型時，跨記憶整理仍可依雙鏈、同專案與全文執行對帳與補鏈；全庫語意去重與跨工作階段偏好歸納需啟用嵌入模型。  
提示：僅設定 1 個對話模型時，快速任務預設繼承整理模型；後續補配嵌入模型會自動為既有記憶建立向量索引，而未設定對話模型期間的工作階段摘要不會事後追補。對話模型與思考等級（`reasoningEffort`）的實測參考見 [模型選型與思考等級參考指南](docs/zh-TW/model-selection.md)。

## 快速開始

```bash
curl -fsSLO https://raw.githubusercontent.com/lonelyman0108/kioku/main/compose.yaml
curl -fsSL -o .env https://raw.githubusercontent.com/lonelyman0108/kioku/main/.env.example   # 依註解產生密碼與主金鑰
docker compose up -d
```

開啟 `http://127.0.0.1:18920`，輸入紀錄中的初始化碼（`docker compose logs kioku`），建立唯一管理員帳號後依引導設定對話模型與 1024 維嵌入模型（亦可先略過，稍後於 **設定 › 模型庫** 補配）。若需區網 HTTP 存取、HTTPS 反向代理、從原始碼建置、設定預設語言（`KIOKU_LOCALE`）或輪換主金鑰，請先閱讀 [部署與維運](docs/zh-TW/deploy.md)。

## 接入

```bash
npx @kioku-memory/cli
```

不帶參數即可進入互動式精靈：自動偵測本機已安裝的 Coding Agent，選定後開啟瀏覽器 `/authorize` 頁面輸入確認碼核准，命令列自動為各工具寫入設定，存取金鑰明文全程不經由瀏覽器。

| 平台 | 啟動載入 | 每輪召回 | 工作階段摘要† | 記憶工具 |
|---|:-:|:-:|:-:|:-:|
| Claude Code | ● | ● | ● | MCP |
| Codex | ● | ● | ● | MCP |
| Gemini CLI | ● | ● | ● | MCP |
| Antigravity | ● | ● | ● | MCP |
| OpenCode | ● | ● | ● | MCP |
| pi | ● | ● | ● | MCP |
| DeepSeek Harness | ● | ● | ● | MCP |
| ZCode | ● | ● | ● | MCP |
| Hermes | ● | ● | ● | 原生轉發\* |
| OpenClaw | ● | ● | ● | 原生轉發\* |
| Hob | ● | ● | ● | 原生轉發\* |
| Oh My Pi | ● | ● | ● | 原生轉發\* |
| 任意 MCP 用戶端 | — | — | — | MCP |

\* `Hermes`、`OpenClaw`、`Hob` 與 `Oh My Pi` 於本機入口透過外掛原生轉發 `/v1/mcp` 的至多 11 個工具；其餘 8 個平台直接經由 MCP 接入。  
† 需啟用對話模型；啟動載入、每輪召回（全文與一跳雙鏈）及 MCP 工具皆可於零模型下使用。

執行需要憑證的指令時，使用 `kioku run -e VAR=<slug>[#<field>] -- <command>` 於子程序中原子注入並自動對輸出遮罩去敏。各平台外掛與 `kioku` / `kioku run` 命令列維護於 [kioku-plugins](https://github.com/lonelyman0108/kioku-plugins)；MCP 端點為 `/v1/mcp`（Streamable HTTP），依存取金鑰權限提供至多 11 個工具：`kioku_boot`、`kioku_search`、`kioku_get`、`kioku_history`、`kioku_browse`、`kioku_create`、`kioku_update`、`kioku_delete`、`kioku_list_credentials`、`kioku_save_credential` 及（可選開啟）`kioku_reveal_credential`，完整 HTTP 契約見 `/v1/openapi.json`。

## 多語言支援

Kioku 全端原生支援 **English（`en`）**、**简体中文（`zh-CN`）** 與 **繁體中文（`zh-TW`）**：

- **Web 控制台：** 自動偵測瀏覽器語言，並可於登入 / 初始化頁、使用者選單與 **設定 › 帳號與登入裝置** 隨時切換。
- **伺服器、MCP、在場引擎與背景整理：** 單次請求優先遵循 `Accept-Language` 標頭；背景工作階段摘要抽取、整理提示詞及未附帶語言標頭的用戶端請求採用執行個體預設語言（可透過 `KIOKU_LOCALE` 或 **設定 › 帳號與登入裝置** 設定）。
- **CLI 與平台外掛：** 支援 `--lang`、`kioku lang`、`KIOKU_LANG` / `KIOKU_LOCALE` 與 TUI 互動切換，並於請求中自動傳遞 `Accept-Language` 與伺服器語言保持一致。

## 常見問題

**開始使用 Kioku 前必須設定嵌入模型或對話模型 API Key 嗎？**
不需要。常駐載入、中文全文（`kioku_zh` BM25）與精確檢索、一跳雙鏈、手動與 MCP 讀寫、版本歷史、結構檢查及託管憑證皆可於零模型下直接使用；各設定檔位的完整功能狀態見 [按需設定模型](#按需設定模型)，初始化時可直接略過並於 **設定 › 模型庫** 隨時補配。

**託管憑證的明文會進入 AI Agent 的上下文嗎？**
預設不會。記憶正文不存放明文秘密或憑證預留位置，`kioku_list_credentials` 也只回傳中繼資料（`slug`、網址、使用者名稱、欄位名稱）。命令列執行時由 `kioku run` 直接將明文注入子程序環境變數並對標準輸出與標準錯誤去敏；僅對明確開啟 `can_reveal_credentials` 的主力金鑰，才允許網頁登入或無 shell 助手按需呼叫 `kioku_reveal_credential`（強制稽核與限頻），且已知明文在進入 `turn_buffer` 前會自動回洗。

**Kioku 能否完全離線執行，且不依賴第三方靜態資源？**
可以。Kioku 僅需兩個自託管容器，介面只使用系統字型堆疊與建置期打包的本機圖示，不向第三方請求字型或圖示 CDN；如需離線使用語意檢索或自動整理，於 **設定 › 模型庫** 指向本機 OpenAI 相容端點即可。

**`kioku` 與 `kioku-plugins` 兩個儲存庫有什麼差別？**
`kioku` 是自託管伺服器、PostgreSQL 資料庫結構、HTTP / MCP 介面與管理介面；[`kioku-plugins`](https://github.com/lonelyman0108/kioku-plugins) 維護 `@kioku-memory/cli`（`kioku` / `kioku run` 命令列）以及 12 個 Agent 平台配接器。

## 開發

```bash
scripts/bootstrap.sh && pnpm install
pnpm dev                      # 後端 18920，管理介面 5173
scripts/check.sh              # 門禁，與 CI 一致
```

| 目錄 | 內容 |
|---|---|
| `apps/server` | 後端：Node 22 + Hono + zod-openapi + Drizzle + pg-boss（15 張扁平資料表） |
| `apps/web` | 管理介面：Vue 3 + Nuxt UI 4（3+1 工作台，由後端託管） |
| `packages/contracts` | 前後端共用的 zod 契約與純工具函式 |

> **給貢獻者：** 提交、PR 與協作規範見 [CONTRIBUTING.md](CONTRIBUTING.md) 與 [AGENTS.md](AGENTS.md)，完整文件索引見 [docs/zh-TW/README.md](docs/zh-TW/README.md)，版本異動見 [CHANGELOG.md](CHANGELOG.md)。

## 社群

歡迎前往 [LINUX DO](https://linux.do) 開源社群交流與回饋。

## 授權條款

[Apache-2.0](LICENSE)。部分演算法與設計靈感源自 [Lore](https://github.com/FFatTiger/lore)（MIT），聲明見 [NOTICE](NOTICE)。
