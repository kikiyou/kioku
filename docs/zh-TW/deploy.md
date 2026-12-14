<p align="right"><a href="../deploy.md">English</a> | <a href="../zh-CN/deploy.md">简体中文</a> | 繁體中文</p>

# 部署與維運

Kioku 伺服器映像直接內建並託管 Web 管理介面；搭配預裝 `pgvector` 與中文分詞（`zhparser`）的 PostgreSQL，整套服務僅需兩個容器即可運行。完整環境變數見文末 [設定參考](#設定參考)。

## 啟動

### 使用發布映像

無須複製程式碼儲存庫，在獨立目錄中準備 `compose.yaml` 與 `.env` 即可啟動：

```bash
mkdir kioku && cd kioku
curl -fsSLO https://raw.githubusercontent.com/lonelyman0108/kioku/main/compose.yaml
curl -fsSL -o .env https://raw.githubusercontent.com/lonelyman0108/kioku/main/.env.example
# 依 .env 中的註解產生密碼與主金鑰
docker compose up -d
```

映像同時發布於 GHCR（`ghcr.io/lonelyman0108/kioku`、`ghcr.io/lonelyman0108/kioku-postgres`）與 Docker Hub 同名倉庫（`lonelyman0108/kioku`、`lonelyman0108/kioku-postgres`）。若拉取 GHCR 較慢，移除 `compose.yaml` 中兩處 `ghcr.io/` 前綴即可。兩個映像共用 `.env` 中 `KIOKU_TAG` 指定的標籤：

| 標籤 | 意義 |
|---|---|
| `latest` | 最新正式版（預設） |
| `X.Y.Z` | 固定不可變正式版，建議正式環境升級時使用 |
| `X.Y` | 該次版本系列下的最新修補版 |
| `edge` | `main` 分支最近一次通過 CI 的提交建置，不保證穩定性 |
| `sha-<短提交>` | `main` 不可變提交建置，用於回滾 `edge` 部署 |

`latest` 始終指向版本號最高的正式版：對舊次版本系列補發維護修補（例如 `0.2.0` 發布後再發 `0.1.5`）只會更新 `0.1`，不會異動 `latest`。預發布版本（例如 `0.1.0-rc.1`）僅發布精確標籤，不推進 `latest`。兩個映像皆提供 `linux/amd64` 與 `linux/arm64` 多架構建置。

### 從原始碼建置

修改程式碼或需要在本機建置映像時，於儲存庫根目錄使用 `docker-compose.build.yml`：

```bash
git clone https://github.com/lonelyman0108/kioku && cd kioku
cp .env.example .env      # 依註解產生密碼與主金鑰
docker compose -f docker-compose.build.yml up -d --build
```

兩份 compose 檔案共用相同的專案名稱（`kioku`）與資料磁碟區名稱（`pgdata`、`kioku-data`），於預建置映像與原始碼建置之間切換不會遺失資料。下文指令以 `compose.yaml` 為例；原始碼建置時請於 `docker compose` 後加上 `-f docker-compose.build.yml`，並將 `pull` 改為 `build`。

### 存取與首次初始化

啟動前請先確認 `.env` 中的 `KIOKU_COOKIE_SECURE`：走 HTTPS 時維持 `true`；僅於區網純 `http://` 存取控制台時改為 `false`，否則瀏覽器會拒收登入 Cookie 並不斷導回登入頁（`http://localhost` 屬於安全上下文，無須修改）。

開啟 `http://<host>:18920`（例如 `http://127.0.0.1:18920`）進入初始化精靈。輸入服務日誌中印出的初始化碼（`docker compose logs kioku`，或於 `.env` 透過 `KIOKU_SETUP_CODE` 指定固定值），確認資料庫並建立唯一的管理員帳號。登入後將進入可選的 **模型設定** 引導頁（`/onboarding`），可一次設定 OpenAI 相容對話模型與 1024 維嵌入模型（共用同一端點或為嵌入模型單獨指定端點），亦可點擊 **稍後設定** 略過，隨時於 **設定 › 模型庫** 補配。完成後可於 **設定 › 終端機與金鑰** 簽發存取金鑰，或執行 `npx @kioku-memory/cli` 經瀏覽器確認授權接入：

- MCP：`http://<host>:18920/v1/mcp`（Streamable HTTP，`Authorization: Bearer <存取金鑰>`）
- 生命週期掛鉤：`POST /v1/lifecycle/event`；完整 HTTP 契約見 `/v1/openapi.json`

## 資料庫初始化與連線池相容

Kioku 支援兩種方式提供資料庫連線：

- **環境變數預配（`DATABASE_URL`）**：設定 `DATABASE_URL`（兩份 compose 檔案預設皆已設定，`db` 容器首次啟動會自動建立應用角色、資料庫與所需擴充）。當資料庫通過啟動檢查且尚無帳號時，`/setup` 會自動略過第 1 步，直接進入第 2 步（建立管理員帳號），並於表單上方顯示設定來源與可收合的遮罩連線摘要。
- **透過初始化頁設定**：未設定 `DATABASE_URL` 時，服務仍會啟動並僅開放初始化端點（其餘業務端點回傳 `503`）。第 1 步填寫主機、連接埠、資料庫名稱、使用者名稱、密碼與 SSL 模式（`disable`、`require`、`verify-full`），並支援於瀏覽器本機貼上連線字串自動拆解欄位。依序點擊 **檢查** 與 **儲存並連線**，Kioku 會立即建連、執行遷移並啟動背景佇列，無須重啟。連線資訊會以 `600` 權限寫入 `<KIOKU_DATA_DIR>/kioku.json` 且不再支援於介面修改；日後變更須編輯 `kioku.json` 或改用 `DATABASE_URL` 並重啟（`DATABASE_URL` 優先權高於 `kioku.json`）。

**資料庫檢查驗證哪些項目：**

- 連線字串語法與連通性（錯誤僅回傳安全的故障類別——無法連線、驗證失敗、逾時、資料庫不存在等，絕不洩露連線字串或底層驅動明細）。
- 單人自託管 Kioku 不啟用列級安全性（RLS），只要目標角色於目標資料庫/結構描述（含 PostgreSQL 15+ 的 `public`）具備 `CREATE` 寫入權限，一般應用角色與超級使用者皆可接入。
- 目標資料庫必須已安裝 `vector`（`pgvector`）與 `zhparser` 兩個擴充。
- 包含舊架構基線前資料表結構（`pre_baseline`，早於 `0000_baseline`）的資料庫會被拒絕，請使用空白資料庫重新初始化。
- 已執行過基線遷移但尚無帳號的資料庫視為可用空庫並正常走初始化；已有帳號的既有 Kioku 資料庫連線後直接進入登入頁；存在無關業務資料表時會顯示提醒。

**使用超級使用者一鍵建庫：** 若既有 PostgreSQL 伺服器僅提供超級使用者憑證，可於初始化頁選擇超級使用者初始化並填寫目標應用角色名稱與資料庫名稱。Kioku 會自動建立帶隨機密碼的 `NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE` 應用角色、新建資料庫、安裝 `vector` 與 `zhparser`，並僅儲存應用角色的連線資訊；超級使用者憑證絕不寫入磁碟或日誌。若自有 PostgreSQL 缺少這兩個擴充，請改用 `kioku-postgres` 映像（`docker/postgres`）或於主機安裝 `pgvector` 與 `zhparser`。

**PgBouncer 與 SSL 相容：** `postgres.js` 連線選項刻意不傳送額外啟動參數，確保於 PgBouncer 等連線池後方正常運作（唯讀探測於交易內執行 `set local statement_timeout` 而非工作階段啟動參數）。針對 `pg-boss` 背景佇列，`sslmode=require` 會自動對應為 `{ rejectUnauthorized: false }`，讓 `node-postgres` 行為與標準 `libpq` / `postgres.js` 一致，避免誤作 `verify-full`。

**持久化資料目錄（`KIOKU_DATA_DIR`）：** 容器內預設為 `/data`（compose 中對應 `kioku-data` 資料磁碟區）。透過初始化頁設定資料庫時必須持久化掛載該目錄，否則重建容器後遺失 `kioku.json` 會退回初始化流程。

**啟動退避重試與唯讀診斷態：** 當已設定的資料庫（`DATABASE_URL` 或 `kioku.json`）於啟動時遇到瞬時故障（無法連線、逾時、驗證失敗、資料庫不存在），Kioku 會維持程序存活（`state = 'unavailable'`）並以指數退避重試（5 秒起，上限 60 秒），恢復後自動切換至正常服務態。重試期間 `/v1/health` 回傳 `503`，控制台顯示資料庫暫時無法使用頁面（含故障類別、排查提示與遮罩目標摘要，不開放初始化頁、不產生初始化碼）。遇到非瞬時阻斷項目——`DATABASE_URL` 格式不合法、缺少擴充、寫入權限不足、舊架構資料庫結構、未知新遷移或主金鑰不符——服務進入唯讀診斷態（`state = 'failed'`，`/v1/health` 回傳 `503`、業務端點暫停、初始化維持鎖定），於控制台呈現結構化檢查項目而不陷入崩潰重啟迴圈。修復資料庫側問題（例如安裝擴充或補齊權限）後，點擊 **重新檢查**（`POST /v1/setup/database/retry`）即可無須重啟直接熱恢復。靜態設定錯誤（`kioku.json` 損毀、不合法的 `KIOKU_SETUP_CODE` 或 `KIOKU_MASTER_KEY` 格式）仍會於啟動時快速失敗。

**初始化碼與指令碼化初始化：** 僅於尚待初始化（未設定資料庫或尚未建立管理員帳號）時才會產生初始化碼。隨機產生的初始化碼具備 130 位元熵，每次重啟輪換，並於建立帳號後立即失效；錯誤嘗試依用戶端限流（15 分鐘內最多 5 次，IPv6 依 `/64` 歸組），不設全執行個體上限。自動化部署可透過 `KIOKU_SETUP_CODE` 固定初始化碼（移除空白與連字號後須為 16–128 字元，例如 `openssl rand -hex 16`）。

指令碼化初始化時，先配好 `DATABASE_URL` 與 `KIOKU_SETUP_CODE` 並啟動服務，再直接對 `/v1/setup` 發送 POST（初始化碼置於 JSON 請求本體，不進網址；回傳 HTTP `201` 即完成且不強制設定模型；`locale` 可選，接受 `en`、`zh-CN` 或 `zh-TW`；即使初始化後模型引導仍處於待處理狀態，`/authorize` 與 `/settings/*` 仍可正常存取）：

```bash
curl -fsS -X POST http://127.0.0.1:18920/v1/setup \
  -H 'content-type: application/json' \
  -d "{\"setupCode\":\"$KIOKU_SETUP_CODE\",\"username\":\"admin\",\"displayName\":\"Admin\",\"password\":\"<至少10位密碼>\",\"locale\":\"zh-TW\"}"
```

## HTTPS 與反向代理

於 `localhost` 以外暴露服務（例如 `https://kioku.example.com`）時，請在前端部署 HTTPS 反向代理：

- 維持 `KIOKU_COOKIE_SECURE=true`。
- 將 `KIOKU_TRUSTED_PROXIES` 設為 Kioku 前方的受信任代理層數（如單層反代設為 `1`；Kioku 自 `X-Forwarded-For` 右側解析真實用戶端 IP），確保登入限流作用於真實來源位址。
- 於 `.env` 設定 `KIOKU_BIND=127.0.0.1`，限制連接埠僅對本機反代開放，避免外部繞過反代偽造 `X-Forwarded-For`。
- 如需 HSTS，請於反向代理側設定；Kioku 本身不下發 HSTS 回應標頭。

## 語言與國際化

Kioku 於 Web 控制台、HTTP / MCP / 在場引擎端點、背景整理提示詞、`kioku-ctl` 以及 CLI / 外掛全端支援三語：`en`（English）、`zh-CN`（简体中文）與 `zh-TW`（繁體中文）。

- **執行個體預設語言：** 持久化存於資料庫（`settings` 鍵 `locale`），可於 **設定 › 帳號與登入裝置** 修改或於 `POST /v1/setup` 時指定。資料庫尚未寫入時回退至 `KIOKU_LOCALE`（或 `KIOKU_LANG`）。此預設語言決定背景任務（工作階段摘要抽取、定時/手動整理）以及未攜帶 `Accept-Language` 標頭的用戶端輸出語言。
- **單次請求覆寫：** HTTP、MCP 與生命週期端點自動遵循標準 `Accept-Language` 標頭（Web 控制台與 `kioku` CLI/外掛皆會自動附帶）。

## 模型設定

模型為可選進階項目——零模型即可運作核心記憶與託管憑證服務。建立管理員帳號後可於引導頁 `/onboarding` 立即設定，亦可隨時於 **設定 › 模型庫**（0 通道時預設顯示一步快速設定表單）、**功能選用**、**定時計畫** 與 **呼叫與用量** 中管理。逐項功能在各檔位下的可用狀態見 [按需設定模型](../../README.zh-TW.md#按需設定模型)：

| 設定檔位 | 外部模型依賴 | 事後補配行為 | 適用情境 |
|---|---|---|---|
| 零模型 | 無（完全離線） | 隨時啟用，不影響既有記憶 | 極簡部署、純 MCP 主動記憶與憑證管家 |
| 僅嵌入 | 1024 維嵌入端點 | 啟用後自動為既有記憶補建索引 | 零背景整理開銷，強化語意與跨語言檢索 |
| 僅對話 | OpenAI 相容對話端點 | 首次啟用自動開啟 24h 增量整理（未改排程時）；停用期輪次不緩衝、不追補 | 已有對話端點，需要自動摘要與規範整理 |
| 嵌入 + 對話 | 1 嵌入 + 1 對話（`fast` 預設繼承） | 自動補建索引並開啟 24h 增量整理（未改排程時）；停用期輪次不追補 | 長期多端重度使用，完整自動養護閉環 |

- **嵌入模型：** 固定 1024 維；連通性測試同時校驗端點可達性與向量維度。啟用、更換或停用嵌入模型時會自動清理舊模型向量，並於啟用新模型後自動觸發背景補齊（亦可手動觸發補齊）。
- **對話與整理模型：** 支援獨立綁定 `fast`（工作階段摘要抽取與輕量任務，預設繼承 `organize`）與 `organize`（背景與按需整理：`standard` / `tidy` / `cross_memory`），各自獨立設定 `reasoningEffort`（`default` 不注入欄位）。定時整理週期範圍為 1–720 小時（預設：增量整理 24h、規範整理 72h、查重與關聯 168h；首次啟用對話模型且未手工改過排程時，系統自動開啟 24h 增量整理）。模型檔位選型與多輪 `reasoningEffort` 實測數據見 [模型選型與思考等級參考指南](model-selection.md)。
- 儲存加密的上游通道 API Key 需要設定 `KIOKU_MASTER_KEY`（密文存入 `settings`）；無須驗證的本機 OpenAI 相容端點即使未配主金鑰亦可設定。

## 維運自檢

於伺服器容器內執行 `kioku-ctl status` 可進行唯讀巡檢，核對資料庫連通性、角色權限、`vector` 與 `zhparser` 擴充、待執行遷移以及 `KIOKU_MASTER_KEY` 是否能解密全部密文（傳 `--json` 輸出結構化 JSON，傳 `--lang <en|zh-CN|zh-TW>` 覆寫輸出語言；絕不印出密碼或金鑰）：

```bash
docker compose exec kioku kioku-ctl status
# 可選：JSON 輸出或顯式指定語言
docker compose exec kioku kioku-ctl status --lang zh-TW --json
```

## 匯出、備份與自動清理

- **備份與遷移（Web 控制台）：** 於 **設定 › 備份與遷移** 可將全部活躍記憶匯出為 JSON 或 Markdown；JSON 匯出可選用使用者口令以 AES-256-GCM 一併加密匯出託管憑證。兩步驟預覽並套用匯入支援 Kioku 備份與外部 Lore 匯出（上傳檔案或填位址拉取），絕不覆蓋既有紀錄；完整遷移步驟見 [從 Lore 遷移至 Kioku](migrate-from-lore.md)。
- **整庫備份與還原：** 使用 PostgreSQL 原生 `pg_dump` / `pg_restore` 備份整個執行個體，並將 `KIOKU_MASTER_KEY` 與資料庫備份分開妥善保存（遺失主金鑰將永久無法解密託管憑證與已儲存的模型 API Key）：

```bash
mkdir -p ~/kioku-backup
docker compose exec db pg_dump -U postgres -Fc kioku > ~/kioku-backup/kioku-$(date +%F-%H%M%S).dump
```

- **自動清理：** 每小時背景清理任務會自動移除過期登入工作階段、過期瀏覽器授權申請、閒置超 24 小時的輪次緩衝、回收桶超 30 天的記憶（連同其關聯或孤立的待確認建議）、過期超 30 天的工作階段摘要（連同其關聯待確認建議與訊號向量）、已處理超 30 天的整理建議、`tidy_checked_versions` / `dream_failed_cooldown` 失效鍵、依保留期清理超期模型呼叫明細與日彙總，以及超過 90 天的安全稽核紀錄。

## 升級與回滾

### 升級

升級前先做一次完整資料庫備份，再切換映像標籤。前向資料庫遷移會於啟動時自動執行。遷移僅支援前向升級：舊版伺服器映像連上包含未知新遷移的資料庫時會進入唯讀診斷態（`state = 'failed'`，`/v1/health` 回傳 `503`）。此外，扁平 V2 基線（`0000_baseline`）不相容基線前的舊架構資料庫，須使用空庫重新初始化。

若追蹤 `latest` 等可變標籤，升級前先自 `http://<host>:18920/v1/health` 記錄目前版本號；若追蹤 `edge`，先記下運行中映像的提交指紋：

```bash
docker inspect --format '{{ index .Config.Labels "org.opencontainers.image.revision" }}' "$(docker compose images -q kioku)"
```

隨後拉取並重啟：

```bash
docker compose pull
docker compose up -d
```

原始碼建置方式請拉取最新提交後執行 `docker compose -f docker-compose.build.yml up -d --build`。

### 回滾

先停止 Kioku，將已遷移的資料庫重新命名留存，新建一個歸屬 `kioku` 的空庫並匯入升級前的備份，再把 `.env` 中的 `KIOKU_TAG` 改回舊版本（`edge` 改為 `sha-<7位提交>`）後重啟。**不要**直接對已升級過的資料庫執行 `pg_restore --clean`（新增資料表與函式會殘留並影響後續遷移）：

```bash
docker compose stop kioku
docker compose exec db psql -U postgres -c 'ALTER DATABASE kioku RENAME TO kioku_upgraded'
docker compose exec db createdb -U postgres -O kioku kioku
docker compose exec -T db pg_restore -U postgres --exit-on-error -d kioku < ~/kioku-backup/<升級前快照>.dump
docker compose up -d
```

確認舊版本恢復健康後，再刪除留存資料庫（`docker compose exec db dropdb -U postgres kioku_upgraded`）。

## 結構化日誌與安全稽核

Kioku 將高頻排障日誌與持久化安全稽核嚴格分離：

- **結構化 JSON `stdout` 日誌（`KIOKU_LOG_LEVEL`）：** 向容器標準輸出寫入 NDJSON 紀錄（`kind: "access" | "audit" | "job" | "app"`，透過 `docker compose logs kioku` 檢視）。預設 `info` 級別會省略常規健康檢查、靜態資源、建議清單輪詢與待核准授權輪詢（`debug` 級別包含）；`4xx`/`5xx`、慢請求（`>= 1s`）以及 MCP HTTP 200 內部工具錯誤自動升格為 `warn`/`error`。高頻唯讀端點（`boot`、`recall`、`lifecycle`、MCP 唯讀）與未驗證 `401`/`429` 僅輸出至 stdout，絕不寫入 PostgreSQL。
- **持久化安全稽核（`audit_logs`，保留 90 天）：** 低頻高危操作——憑證取值/檢視/增刪改、登入/撤銷工作階段/改密、存取金鑰生命週期、瀏覽器授權核准與領取、匯出匯入、徹底刪除記憶以及模型庫變更——會持久化存入 PostgreSQL 並於 90 天後自動清理。可於 Web 控制台 **設定 › 帳號與登入裝置** 檢視全域可篩選紀錄，或於單條憑證右欄檢視 **存取與變更紀錄**。
- **備份範圍：** 控制台的 JSON / Markdown 匯出有意排除 `audit_logs` 與憑證的 `lastUsedAt` 中繼資料；完整封存請使用 `pg_dump`。

## 主金鑰輪換

由於單人執行個體密文項目極少，主金鑰輪換於服務**啟動時同步完成**，在對外接收流量前重封全部託管 `credentials` 與 `settings` 中的上游模型 API Key：

1. 將目前金鑰移至 `.env` 的 `KIOKU_MASTER_KEY_PREVIOUS`，產生新金鑰（`openssl rand -base64 32`）填入 `KIOKU_MASTER_KEY`。
2. 重啟服務（`docker compose up -d`）。對外服務前，Kioku 會以新主金鑰重封全部由舊金鑰包裹的資料金鑰，並於日誌輸出輪換摘要。
3. 確認啟動成功且 `kioku-ctl status` 健康後，自 `.env` 移除 `KIOKU_MASTER_KEY_PREVIOUS` 並再次重啟，同時離線妥善保管新主金鑰。

若尚未完成重封即提前移除 `KIOKU_MASTER_KEY_PREVIOUS`，服務會進入唯讀診斷態（`state = 'failed'`，`/v1/health` 回傳 `503`）並提示保留舊金鑰。

## 設定參考

### 伺服器執行期環境變數

| 變數 | 預設值 | 說明 |
|---|---|---|
| `DATABASE_URL` | 可選 | PostgreSQL 連線字串，優先權高於 `<KIOKU_DATA_DIR>/kioku.json`；兩者皆未設時僅開放初始化頁 |
| `KIOKU_DATA_DIR` | `apps/server/.data`（映像內 `/data`） | 存放經初始化頁寫入的 `kioku.json`；未設 `DATABASE_URL` 時 `kioku-ctl status` 亦讀取此目錄 |
| `KIOKU_LOCALE` / `KIOKU_LANG` | `en` | 可選執行個體預設語言（`en`、`zh-CN` 或 `zh-TW`，`KIOKU_LOCALE` 優先於 `KIOKU_LANG`），於資料庫尚未儲存 `settings.locale` 前生效 |
| `KIOKU_LOG_LEVEL` | `info` | 結構化 JSON `stdout` 日誌級別（`debug`、`info`、`warn`、`error` 或 `silent`）；除 `silent` 外安全 `audit` 通道恆定輸出，不合法值會阻止啟動 |
| `KIOKU_RECALL_MIN_SCORE` | `0.22` | 可選混合檢索靜音門檻（`0`–`1` 小數），僅於向量 + 全文混合召回生效時啟用（`prompt.submit`、`POST /v1/recall` 與 `kioku_search`）；純全文回退維持 `0.22`，1 跳雙鏈鄰居依衰減係數縮放。更換嵌入模型後建議重新標定，不合法值會阻止啟動 |
| `KIOKU_SETUP_CODE` | 隨機產生 | 固定初始化碼（移除空白與連字號後須為 16–128 字元，過短會阻止啟動）；未設時待初始化期間每次啟動產生新碼並印出至日誌 |
| `KIOKU_MASTER_KEY` | 空 | Base64 編碼的 32 位元組主金鑰（`openssl rand -base64 32`），用於加密託管憑證與上游模型 API Key；未設定時相關加密能力停用 |
| `KIOKU_MASTER_KEY_PREVIOUS` | 空 | 舊主金鑰，僅於主金鑰輪換（或還原輪換前備份）期間設定，同步重封完成後移除 |
| `KIOKU_COOKIE_SECURE` | `true` | 為登入 Cookie 標記 `Secure`（僅 HTTPS 傳輸，瀏覽器豁免 `localhost`）；僅區網純 HTTP 存取時改為 `false` |
| `KIOKU_TRUSTED_PROXIES` | `0` | Kioku 前方的受信任反向代理層數（`0`–`10`），自 `X-Forwarded-For` 右側擷取用戶端 IP；直連部署維持 `0` |
| `PORT` | `18920` | HTTP 監聽連接埠 |
| `KIOKU_WEB_DIR` | `apps/web/dist` | 建置後的 Web 控制台靜態資源目錄；缺少時僅提供 API 服務 |
| `KIOKU_MIGRATIONS_DIR` | `apps/server/migrations` | 資料庫遷移檔案目錄 |

### Compose 與資料庫容器環境變數

供 `compose.yaml`、`docker-compose.build.yml` 與 `kioku-postgres` 初始化指令碼（`docker/postgres/init/10-kioku.sh`）使用：

| 變數 | 預設值 | 說明 |
|---|---|---|
| `POSTGRES_PASSWORD` | Compose 必填 | `db` 容器的 PostgreSQL 超級使用者密碼（建議 `openssl rand -hex 24`） |
| `KIOKU_DB_PASSWORD` | Compose 必填 | `kioku` 應用角色密碼，由 Compose 併入 `DATABASE_URL`（建議使用 `openssl rand -hex 24` 純十六進位字元以免 URL 逸出問題）；`kioku-postgres` 首次初始化時亦支援可選的 `KIOKU_DB_USER`（`kioku`）與 `KIOKU_DB_NAME`（`kioku`） |
| `KIOKU_BIND` | `0.0.0.0` | 主機對應 `18920` 連接埠的監聽位址；位於反向代理後方時請設為 `127.0.0.1` |
| `KIOKU_TAG` | `latest` | `compose.yaml` 中 `kioku` 與 `kioku-postgres` 共用的映像標籤 |
