# live-data-trigger（Cloudflare 外部觸發）

## NBA 今晨結果圖卡（#141）

部署後，Worker 以台灣時間每天 11:45–15:45 每 15 分鐘用既有 `GH_TOKEN` 派送 `nba-post-card.yml` 到 `main`。15:45 帶 `fallback: "true"`，有未完賽場次時可產出保底圖。圖卡以 Cloudflare 叫醒為主，GitHub 原排程為備援。手動執行可只填 `date`，`fallback` 預設關閉。

第三條 cron `*/15 4-7 * * *` 補台灣 12:00–15:45。這段是預覽頁例行暫停時段，因此預覽仍只在兩條原有 cron 派送。第三條也不會啟動棒球或足球的檢查及派送。11:45 在原 cron 內，會同時派送預覽頁與圖卡。

要叫醒其他 workflow，可在 `worker.js` 的 `WORKFLOW_WAKES` 加一筆。`workflow` 填檔名，`from` 和 `through` 填同一天的台灣時間（`HH:mm`，含首尾）。固定時刻可改用 `times` 陣列。可選的 `inputsByTime` 用 `HH:mm` 指定該拍的輸入。時段與時刻都需落在 Worker 已設定的 cron 之內。每筆派送各自用 `ctx.waitUntil` 送一次 GitHub POST，錯誤只寫 console。

這項變更沿用現有方案、密鑰與綁定。部署後本 repo 使用 3 條 cron，免費方案上限為每帳號 5 條。新增派送只送一個 POST，等待 GitHub 回應的時間不計入免費方案每次 cron 的 10 毫秒 CPU 上限。[Cloudflare Workers 限制](https://developers.cloudflare.com/workers/platform/limits/#cpu-time)

### 站主核准後部署與回滾

合併到 `main` 後，先確認 `nba-post-card.yml` 已接受 `fallback`。Worker 需另外在 Cloudflare 儀表板更新。

1. 開啟 **Workers & Pages → live-data-trigger → Deployments**，記下正在使用的版本 ID。
2. 在 **編輯代碼**部署新版 `worker.js`，保留既有 `football-leagues.mjs` 匯入。若儀表板使用單檔程式，可在 repo 根目錄先用 `npx esbuild cloudflare/live-data-trigger/worker.js --bundle --format=esm --outfile=/tmp/live-data-trigger.js` 打包，再貼上產生的檔案。程式部署後，到 **設定 → 觸發事件 → Cron** 加上 `*/15 4-7 * * *`，保留兩條原 cron、`GH_TOKEN` 和 `DB`。
3. 回讀確認部署版本、三條 cron、`GH_TOKEN` 和 `DB`。cron 傳播最多需 15 分鐘。下一次圖卡時段可在 GitHub Actions 確認 `workflow_dispatch`，並核對中午原本暫停的預覽頁派送。[Cloudflare Cron Triggers](https://developers.cloudflare.com/workers/configuration/cron-triggers/)
4. 回滾時先移除 `*/15 4-7 * * *`，等變更傳播後，再到 **Deployments** 以原版本 ID 執行 **Rollback**，確認回到兩條原 cron。這個順序可避免舊程式在中午派送預覽頁。[Cloudflare 版本回滾](https://developers.cloudflare.com/workers/versions-and-deployments/rollbacks/#via-the-cloudflare-dashboard)

## NFL 排程

Worker 以現有三條 cron 涵蓋的台北 10:00、16:00、22:00，向 `main` 派送 `nfl-odds.yml`。GitHub 每天台北 22:17 提供備援。

1. 站主核准合併後，先在 GitHub Actions 手動執行 `nfl-odds`，核對資料與狀態。
2. 記下 Cloudflare `live-data-trigger` 目前使用的版本 ID，再部署這次更新的 Worker 程式。沿用現有三條 cron、`GH_TOKEN` 與 `DB` 綁定。若需單檔，依上方既有的 `esbuild` 指令打包。
3. 到下一個 NFL 時刻，在 GitHub Actions 核對 `workflow_dispatch` 的結果。需要回滾時，將 Worker 切回第 2 步記下的版本。

## 2026-12-01 加派預覽頁資料

每個 15 分鐘時點（兩條既有 cron 都算），Worker 另外用既有 `GH_TOKEN` 對 `preview-phase1-data.yml`（main）送 workflow_dispatch。這段放在獨立的 `ctx.waitUntil(dispatchPreview(env))`，自己 try/catch，失敗只寫 console，不寫 D1、不影響棒球／足球派送與回查；cron、綁定、密鑰都沒有改。測試：`node --test cloudflare/live-data-trigger/test-preview-dispatch.mjs`。回滾：Cloudflare 部署改回版本 `59bc9abd-1ec1-4936-96b9-d50234d677cc`（2026-11-10 的上一版）。

## 2026-11-05 五聯賽接入

足球分支現讀 `football/scripts/football-leagues.mjs` 的五聯賽集合（英超、西甲、義甲、德甲、法甲）。每次 15 分鐘時點對五聯賽當日與次日賽程做輕量查詢，同時到期的 `league:id:windowMinutes` 目標以 `trigger_matches_json` 合併派送一次 `football-data.yml`。D1 `football_triggers.match_ids` 保存帶聯賽前綴的目標 ID，公開 `football/data/manifest.json`、各聯賽狀態與單場 JSON 可對照 run ID、同批資料時間及賽事 ID。單一聯賽輕量查詢失敗會留 `check_failure`，其餘成功聯賽仍可派送；既有棒球 Cron、D1 與 `GH_TOKEN` 繫結不變。

程式版本 `f32af46` 已透過 Cloudflare Worker multipart upload 部署；部署後回讀確認 `DB`（D1）、`GH_TOKEN`（Secret）與兩條原 cron 均保留。GitHub [push run 42004303798](https://github.com/yaoshengmarketing-prog/101/actions/runs/42004303798) 已完成五聯賽正式資料首次發布。此段覆蓋下方 2026-10-31 試行時「只查英超／傳 event_id」的歷史描述；真正五聯賽外部時窗派送仍待實際到期賽事驗收。

目的：把棒球賽前時段（台灣 21:00–11:45）的更新間隔從「GitHub 排程每 30 分鐘、而且常延遲」縮短到排定每 15 分鐘觸發一次；另加一條獨立足球分支檢查開球前 90／30 分鐘。
這個 Worker 只負責定時觸發與回查。棒球仍由 `.github/workflows/live-data.yml`、足球由 `.github/workflows/football-data.yml` 各自取數、QA 與保存結果，網站發布由 `site-pages` 統一整合；GitHub 原生排程保留為備援。

### 足球資料完成與公開回查

- `football-data` 成功只代表資料工作成功。D1 的 `run_id`、`run_status`、`conclusion` 繼續記錄足球資料工作；只有公開 `manifest.runId` 與該資料 run ID 相同、目標場次與同批時間核對成功，才寫 `public_generated_at`。網站發布 run ID 不取代資料內的 `runId`。
- 資料已成功但仍等待發布，或公開站已採用其他批次時，`public_generated_at` 留空，不標成發布成功，也不因此重新派送或延長快照期限。留空表示尚未觀測到該批公開，不能推定它從未發布。
- 回查維持最近 24 小時、每輪最多 20 列，按最久未回查的列輪轉。`dispatch` 列的 `checked_at` 記錄最近一次回查時間，查無對應 run 或單筆公開檔讀取失敗也會更新，避免舊待確認列一直占用名額；`check_ok`／`check_failure` 列的 `checked_at` 仍記錄輕量賽程檢查時間。
- 超過 24 小時尚未核實公開的資料不再自動補查，仍保留原結果與空白公開時間；現有 30 天紀錄保留與 90／30 分鐘派送窗口不變。

| 項目 | 內容 |
|---|---|
| Worker | `live-data-trigger`（Cloudflare 帳號 Yaosheng.marketing@gmail.com's Account，帳號 ID `73304c8bf136dd0c432ae88c227c7a40`；該帳號是 Workers 付費方案） |
| 排程（UTC） | 原兩條 `*/15 0-3,13-23 * * *`、`*/15 8-12 * * *` 都派預覽頁。棒球走第一條，足球在 UTC 08:00–22:45 的原有時點檢查。#141 新增 `*/15 4-7 * * *` 補圖卡時段。 |
| 紀錄 | D1 資料庫 `live-data-trigger-log`，表 `triggers`（`schema.sql`），保留 30 天 |
| 公開紀錄 | https://live-data-trigger.yaosheng-marketing.workers.dev/log（最近 200 筆，不含密鑰） |
| 密鑰 | `GH_TOKEN`：站長自建，只存在 Cloudflare Secret |
| 程式 | `worker.js`；設定紀錄在 `wrangler.toml`（實際部署透過 Cloudflare 儀表板 UI，見「設定與交接紀錄」） |

## 足球賽前獨立觸發（2026-10-31 試行）

- Worker 在足球時段向 ESPN 唯讀查當日及次日英超賽程；只有某場距離排定時點約 90 或 30 分鐘才派送 `football-data.yml`，帶入 `event_id` 和 `trigger_id`。同一時點多場到期只派送一次完整重建，D1 的 `match_ids` 記下涵蓋場次。GitHub run 名稱、D1 `football_triggers` 及公開 `status.json.runId` 可逐段對應。公開紀錄入口：`https://live-data-trigger.yaosheng-marketing.workers.dev/football-log`。
- `football_triggers` 與棒球 `triggers` 分表，保留 30 天。它記錄排定／實際送出時間、GitHub HTTP／run ID／結果，以及 run ID 相符時公開頁資料時間與名單查詢狀態。ESPN 輕量檢查失敗只記 `check_failure`，不呼叫足球 workflow，不撤下有效快照，也不改其期限。
- 原棒球 cron 觸發時，原棒球函式照常執行；新增 UTC 08:00–12:45 的 cron **只跑足球**。沒有新增密鑰或更動棒球 workflow。足球 GitHub 原生排程仍保留。台彩快照由足球 repo 讀取，不因外部加跑重新取得賠率。
- 目標熱刺對水晶宮開球 UTC 10/31 17:30，預期外部時點 UTC 16:00／17:00（台灣 11/1 00:00／01:00）；真正觸發、名單及公開更新仍以當晚紀錄驗收。Cloudflare [Cron Trigger 文件](https://developers.cloudflare.com/workers/configuration/cron-triggers/)指出新 cron 可能需要最多 15 分鐘傳播。

## 怎麼對應 Cloudflare 觸發和 GitHub run

- 每次觸發的編號是 `cf <排定時間 UTC>`，例如 `cf 2026-09-24T13:15Z`。這個編號會帶進 workflow_dispatch，所以 GitHub run 的名稱是 `live-data cf 2026-09-24T13:15Z`。
- `/log` 每一列記錄以下欄位：
  - `sent_at`：送出時間
  - `http`：GitHub 回應碼。null 表示沒有回應，或是在送出前就失敗了
  - `ms`：耗時
  - `error`：錯誤內容，包括「逾時（15 秒沒有回應）」「GH_TOKEN 尚未設定」、GitHub 回的錯誤
  - `run_id`：對應的 GitHub run
- 後面的觸發會回頭補查前面觸發的 run 結果，補上 `run_status`、`conclusion`、`run_started_at`、`run_updated_at`。
- `conclusion` 是 `cancelled` 時，通常是排隊中的這次觸發被更新的觸發取代了。這是預期行為，最新那次跑完就夠。
- 101 的 live-data 每次有資料變動時，會把 `/log` 一起存成 `data/cf-trigger-log.json`，所以 GitHub 上也留有紀錄。
- 101 的 live-data 每次開始時也會檢查這份紀錄，時段是台灣 21:40–11:59。出現下面任一情況，就開一則 issue「[live-data] Cloudflare 外部觸發異常」，並 @ 站長：
  - 最近兩次送出都失敗
  - 超過 40 分鐘沒有觸發

  恢復正常後，會自動留言並關閉這則 issue。

判斷外部觸發有沒有成功，請看 `/log` 或 run 名稱裡的 `cf` 編號，不要只看 `event=schedule` 的次數。外部觸發在 GitHub 上顯示的是 `workflow_dispatch`。

## 兩種觸發並存時

- workflow 設有 `concurrency: live-data`：同時只會有一個 run 在跑，最多一個在排隊。新的排隊會取代舊的排隊（舊的顯示 cancelled），所以不保證每個排隊的 run 都會依序跑完。
- 每個 run 都以自己「開始的時間」抓資料，前一個 run 推上去的 commit 也在它 checkout 的範圍內。因此舊資料不會蓋掉新資料，也不會補跑已經過期的檢查。
- 資料沒有變動就不會 commit（`scripts/data-changed.mjs`）。

## GitHub token（站長自己建立，不要貼到對話或 repo）

1. 登入 GitHub，右上角頭像 → **Settings** → 左側最下方 **Developer settings** → **Personal access tokens** → **Fine-grained tokens** → **Generate new token**。
2. **Token name**：`live-data-trigger (Cloudflare)`。**Resource owner**：`yaoshengmarketing-prog`。
3. **Expiration**：建議 **90 天**，或自訂一年以內（見下方「有效期限與更換」）。
4. **Repository access**：選 **Only select repositories** → 只勾 `yaoshengmarketing-prog/101`。
5. **Permissions** → **Repository permissions** → **Actions**：**Read and write**。
   - 其他權限一律維持 No access。
   - **Metadata: Read-only** 是 GitHub 自動帶入的必要項目，不用管。
6. **Generate token**，複製畫面上的 token。這個畫面只會出現一次。
7. 到 Cloudflare 儀表板 → **Workers & Pages** → `live-data-trigger` → **Settings** → **Variables and Secrets** → **Add**：
   - **Type**：**Secret**
   - **Variable name**：`GH_TOKEN`
   - **Value**：貼上 token
   - 按 **Deploy**（或 Save）
8. 完成。下一個 15 分鐘整點（台灣 21:00 以後）就會開始觸發，可以到 `/log` 確認 `http` 是 200。

權限說明：Actions 讀寫權限能觸發、取消、重跑這個 repo 的 workflow，也能讀執行紀錄。它不能改程式碼、不能讀 Secrets，也碰不到其他 repo。

## 有效期限與更換

- 到期前，GitHub 會寄信提醒。到期或被撤銷後，送出會回 HTTP 401：
  - `/log` 會看到錯誤；
  - 101 會開「Cloudflare 外部觸發異常」issue。
  - 網站不會停，只是回到 GitHub 原生排程的間隔。
- 更換步驟：
  1. 照上面第 1–6 步建一個新的 token。
  2. 到 Cloudflare 的 `GH_TOKEN` 按 **Edit**，貼上新值後 **Deploy**。
  3. 確認 `/log` 下一次觸發是 200。
  4. 回 GitHub 的 Fine-grained tokens 頁面刪除舊 token。
- 懷疑 token 外洩時，先在 GitHub 刪除舊 token，再做以上更換。

## 費用

2026-09-24 在 Cloudflare 儀表板 → Workers 方案 查證：這個帳號**目前是 Workers 付費方案**（US$5／月＋超額用量）。免費方案那一欄顯示「降級」，付費那一欄顯示「目前方案」。同一天的用量面板顯示「可計費使用量（本期）$0.00，尚未產生可計費使用量」。本服務不需要另外付費。

| 項目 | 付費方案包含 | 本服務用量 |
|---|---|---|
| Workers 請求 | 每月 1,000 萬次，超過每百萬次 US$0.30（全帳戶共用，也包含其他 Pages Functions；帳戶本期 9/1–9/24 累計 2.08M） | 每天 60 次排程觸發，加上查看 `/log` |
| 每次觸發的外部請求 | 上限 10,000 | 2（送出 1、補查 1） |
| Cron Trigger | 每個帳號 250 個 | 用 1 個 |
| D1 | 每月讀取 250 億列、寫入 5,000 萬列（超過另計），儲存 5 GB | 每天寫入約 120 列、讀取約 12 萬列 |
| GitHub Actions | 公開 repo 的標準 runner 不收費 | — |

更正：本檔前一版（commit 3fac71f）寫「接近每天 10 萬次免費上限」。那是誤以為帳號是免費方案，實際上是付費方案，以本段為準。
付費方案在哪裡：Cloudflare 儀表板左側 **運算 → Workers 方案**（https://dash.cloudflare.com/73304c8bf136dd0c432ae88c227c7a40/workers/plans ）；帳單在 **管理帳戶 → 計費**。

## 設定與交接紀錄

以下設定不在 repo 裡，是在 Cloudflare 或 GitHub 網頁上操作的。接手的人照這裡就能找到、核對、重做。

| 日期（台灣） | 誰 | 在哪裡做 | 做了什麼 |
|---|---|---|---|
| 2026-09-24 12:09 | Claude | Cloudflare D1（MCP） | 建立資料庫 `live-data-trigger-log`（id `5d985a28-52f4-4f9a-8831-a46f228365df`，APAC），執行 `schema.sql` 建立 `triggers` 表 |
| 2026-09-24 12:4x | Claude | Cloudflare 儀表板 → Workers 和 Pages → 建立 → 從 Hello World 開始 | 建立 Worker `live-data-trigger`，在「編輯代碼」貼上 `worker.js` 後部署。線上程式碼已用 MCP 讀回，與 repo 一致 |
| 2026-09-24 12:5x | Claude | Worker → 設定 → 繫結 | 新增 D1 繫結：名稱 `DB` → `live-data-trigger-log` |
| 2026-09-24 12:5x | Claude | Worker → 設定 → 觸發事件 → Cron | 新增 `*/15 0-3,13-23 * * *`，部署 |
| 2026-09-24 12:5x | Claude | 驗證 | `/log` 回 200、內容為空表 |
| 2026-09-24 13:2x | 站長 | GitHub → Settings → Developer settings → Fine-grained tokens | 建立 token：只限 `yaoshengmarketing-prog/101`，Actions: Read and write，Metadata: Read-only（必選），**到期日 2027-09-24** |
| 2026-09-24 13:2x | 站長（Claude 開好視窗、填好名稱） | Worker → 設定 → Runtime variables and secrets → 新增變數 | 環境選「生產」，名稱 `GH_TOKEN`，勾選「秘密」，值由站長貼上 → Add variable and deploy。已確認清單顯示「秘密 GH_TOKEN 值已加密」，Cron 與 D1 繫結都還在 |

注意事項：
- Cloudflare 儀表板的寫入 API 從頁面內呼叫一律回 403，所以部署走 UI。以後要更新程式，照同樣方式：Worker →「編輯代碼」→ 全選後貼上 repo 的 `worker.js` → 部署。部署後用 MCP `workers_get_worker_code` 或儀表板確認內容。
- token 的值只存在 Cloudflare Secret，repo 和對話紀錄裡都沒有。token **2027-09-24 到期**，到期前照「有效期限與更換」換新。
- 要暫停外部觸發：Worker → 設定 → 觸發事件，刪除 Cron（或刪除 `GH_TOKEN`）。網站仍會靠 GitHub 原生排程更新。
- 第一次實際觸發排在 2026-09-24 21:00（台灣）。驗證結果寫在 workspace `00_PROJECT_STATUS.md` §9 與 101 的 `data/cf-trigger-log.json`。

### 驗證用的排程檢查（2026-09-24 建立）

| 任務 ID | 觸發時間（台灣） | 執行環境 | 檢查內容 |
|---|---|---|---|
| `trig_019w8pkwJqAimvDwCVXg9bKf` | 2026-09-24 21:20，只跑一次 | Claude 排程任務，Anthropic 雲端；叫醒原對話（session_01BFMsEEsDZQXV92nTu3Sff8）接著執行 | 21:00、21:15 兩次觸發 |
| `trig_01SrAY2SW9tJEabtQYc1KKN7` | 2026-09-24 22:20，只跑一次 | 同上 | 21:00–22:15 共 6 次觸發：統計與延遲；確認有效後才改頁面上的時段文字 |

- 核對順序：Cloudflare 送出 → GitHub run → 資料結果 → 網站更新。
- 用到的工具都在雲端，**不需要站長電腦開著**：
  - Cloudflare D1 MCP：讀 `triggers` 表。Worker 下一次觸發時，會把前一次的 run 狀態和結果回填進來。
  - raw.githubusercontent：讀 `live/data/manifest.json`，只拿來核對網站是否已發布，不用來判斷資料有沒有變動。
  - WebFetch（網址加 `?t=` 避開快取）：讀 Pages 網站的 manifest。**首晚實測 WebFetch 會回傳好幾小時前的舊版（21:22 讀到 13:06 的版本）**，所以網站是否更新改以 Chrome 直接讀網站（`cache: no-store`，看 `generatedAt` 與 `last-modified`）或「pages build and deployment」run 的完成時間為準；兩者都拿不到時標「待確認」。
- 站長電腦和 Chrome 只有兩件事會用到，電腦沒開時兩件都延後補做，不影響判讀：
  - 查 GitHub API 各步驟的細節；
  - 把檢查結果上傳回 GitHub。雲端沙箱連不到 api.github.com，也不能寫入 GitHub。
- 判讀方式：
  - 資料有沒有變動，看**該次 run 自己的判定步驟**（workflow `aa21b3f` 起新增）。Worker 補查 run 時會讀這兩個步驟，記進 D1 的 `result` 欄。
  - **成功並提交**：`result=changed`，也就是「判定：資料有變動（提交）」這個步驟是 success。
  - **成功、資料沒變、不需提交**：`result=unchanged`，也就是「判定：資料沒有變動（成功檢查，不提交）」這個步驟是 success。這也算正常成功。
  - **待確認**：`result` 是 null 或 unknown（還沒回填，或讀不到步驟紀錄）。不會因為 manifest 時間沒更新，就推定資料沒變。
  - **未執行**：沒有對應的 run。
  - **被取代**：cancelled，由較新的觸發取代。不算失敗，也不算執行。
  - **進行中**：還沒回填、排隊中、執行中或 Pages 發布中，不提前宣告成功。
- 事前連線測試（2026-09-24 14:4x–17:5x）沒做成：原本要在 Cloudflare 臨時加一個 cron，但 Worker 設定頁多次載入後一直空白，所以沒加。**token 和設定都沒有動**，等 21:00 實際觸發的回應再判斷。

| 日期（台灣） | 誰 | 在哪裡做 | 做了什麼 |
|---|---|---|---|
| 2026-09-24 18:0x | Claude | 101 workflow（`aa21b3f`） | publish 步驟輸出 `changed`，新增兩個判定步驟，每次 run 都留下自己的判定 |
| 2026-09-24 18:0x | Claude | Cloudflare D1（MCP） | `ALTER TABLE triggers ADD COLUMN result TEXT` |
| 2026-09-24 18:0x | Claude | GitHub Actions 手動測試 run `35984883627`（名稱 `live-data test verdict-steps`，手動觸發，不算外部觸發） | 判定步驟實測：「判定：資料有變動（提交）」success，另一個 skipped，整體 success |
| 2026-09-24 18:1x | Claude | Cloudflare 儀表板 → Worker →「編輯代碼」貼上 `worker.js`（`a716d60`）→ 部署 | 補查 run 時讀判定步驟，寫入 `result`。部署版本 `c7324b4e`；用 MCP 讀回線上程式碼，與 repo 一致；設定頁確認 `GH_TOKEN` 秘密、`DB` 繫結、Cron（下次 13:00Z）都還在 |
| 2026-09-24 21:2x | Claude | GitHub API（Chrome） | 首批 21:00、21:15 核對：兩筆都送出（HTTP 200），對應 run `36002861119`（changed）、`36004471492`（unchanged）；網站 21:02:45 已是新版 |
| 2026-09-24 22:2x | Claude | 101 `live/assets/app.js`（網頁上傳） | 賽前時段說明改為「排定每 15 分鐘（Cloudflare 觸發，GitHub 排程備援；實際會有延遲）」 |
| 2026-09-24 22:2x | Claude | 101 `scripts/watch.mjs`（網頁上傳） | Cloudflare 異常通知內文更正：GitHub 原生排程可能數小時才跑一次，不是「回到約 30 分鐘」 |
| 2026-09-26 02:3x | Claude | 101 workflow（`b2edd79`，網頁上傳） | checkout 加 `ref: main`：排隊的 run 開始時取 main 最新版，不再用觸發當下的舊版（原因見下方「維護紀錄」） |

### 首晚實測（2026-09-24 台灣 21:00–22:15，共 6 個時段）

延遲都從排定的整刻（例如 21:00:00）算起。Cloudflare 回報的排定時間每次都是整刻過 47 秒。

| 時段（台灣） | 送出 | GitHub run | run 開始 | run 結束 | 資料結果 | 網站可見 |
|---|---|---|---|---|---|---|
| 21:00 | HTTP 200，21:01:29 | `36002861119` success | +1:31 | +2:09 | changed（提交 `3c877c2`） | Pages 部署完成 +2:58（網站檔案時間 21:02:45） |
| 21:15 | HTTP 200，21:15:55 | `36004471492` success | +0:56 | +1:14 | unchanged（不需提交） | — |
| 21:30 | HTTP 200，21:31:06 | `36006204884` success | +1:07 | +1:26 | unchanged | — |
| 21:45 | HTTP 200，21:45:52 | `36007917661` success | +0:54 | +1:22 | unchanged | — |
| 22:00 | HTTP 200，22:01:12 | `36009740435` success | +1:13 | +1:37 | changed（提交 `9fb64d4`） | Pages 部署完成 +2:58 |
| 22:15 | HTTP 200，22:15:50 | `36011515754` success | +0:51 | +1:12 | changed（提交 `f75076a`）：D1 22:30 才回填，先用 GitHub API 查判定步驟 | Pages 部署完成 +1:57（網站檔案時間 22:16:48） |

- 統計：送出成功 6/6；有對應 run 6/6；run success 6/6；changed 3/6、unchanged 3/6；cancelled 0/6；未執行 0/6；待確認 0/6（22:15 的 D1 還沒回填，但已用 API 確認）。
- 延遲：排定→run 開始，中位數 1:02、最大 1:31（6 筆）；排定→run 結束，中位數 1:24、最大 2:09（6 筆）；changed 的排定→網站可見（Pages 部署完成），中位數 2:58、最大 2:58（3 筆）。
- 同一時段內（台灣 20:30–22:20），GitHub 原生排程 0 次；今天（台灣 9/24）原生排程共 5 次：01:57、05:26、07:55、12:36、19:34。賽前更新實際上全靠 Cloudflare 觸發。
- 沒有發生重複執行或互相取代（cancelled 0）。
### 延遲數字的意思

首晚實測的 2–3 分鐘，是「**排定觸發時間 → 網站部署完成**」的實測值，不是「來源資料變動 → 頁面更新」的保證。來源在兩個時段之間變動時，要等下一個 15 分鐘時段才會被抓到；GitHub 本身也可能延遲。

### 維護紀錄

**2026-09-25 01:01（台灣）run `36031388985` commit 失敗**
- 現象：取數、牛棚、QA 都成功；commit 步驟的 `git pull --rebase` 在 `data/`、`live/data/` 多個檔案發生內容衝突（日誌：`d094e40..2106ded main -> origin/main`、`CONFLICT (content)`）。
- 原因：GitHub 原生排程 run `36031364551`（17:01:08Z 建立）和 Cloudflare 觸發的 run（17:01:20Z 建立）幾乎同時。後者依 concurrency 排隊，等前者推上 `2106ded` 才開始，但 `actions/checkout` 預設取「觸發當下」的版本 `d094e40`，拿舊資料當基準產生新資料，和前者的提交衝突。
- 影響：這一輪的資料沒推上去；網站仍是前者 17:01:25Z 推上的版本。依頁面邏輯，「最近一次自動更新執行失敗」紅色提示會顯示到下一個成功 run 結束（約 15 分鐘）。
- 通知與恢復：失敗通知步驟開了 issue #1（17:01:44Z）；下一輪 01:15 run `36033098099` 成功後自動留言並關閉（17:16:25Z）。01:15、01:30、01:45 都成功。
- 範圍：9/24 13:00Z 起 91 個 live-data run，只有這 1 個遇到「排隊期間前一個 run 推了新提交」，也是唯一的失敗（失敗 1/91）。
- 修正（最小）：checkout 加 `ref: main`，排隊的 run 開始時取 main 最新版。沒有改成強制覆蓋，`git pull --rebase` 照舊。
- 驗證：修正後第一個 run `36175484527`（cf 18:45Z）日誌顯示 `ref: main`；之後 18:45–19:45 共 5 個 run 都成功。「兩個 run 撞在同一分鐘」的情況還沒再發生，下次發生時才是實際驗證；若再失敗，會照常開 issue。

**2026-09-25 19:41（台灣）issue #2「超過 6 小時沒有成功更新」**
- 白天不在 Cloudflare 時段（11:45–21:00），只靠 GitHub 原生排程：12:46 跑過之後，下一次是 19:40（原定 14:07、17:07 都沒跑）。同一個 run 開 issue、10 秒後成功並關閉。
- 白天沒有進行中的比賽，影響小；暫不調整。
