# 台灣運彩公開賽事每日旁聽與離線匯入

## 1. 目標與限制

「箱子裡的瀏覽器代理」每天用登出的瀏覽器開啟官網公開賽事，貼上 v4 唯讀 hook，在內嵌頁操作日期、球種、聯賽優惠券和分頁。hook 只旁聽頁面自己發出的請求、收到的回應與通知。下載的 JSON 留在 repo 外，再交給 repo `101` 的匯入器。離線匯入從本機讀取 JSON 和賽程資料。`--commit` 用到的 Git 網路連線只連 repo 的 `origin`。

- 官網入口為 `https://www.sportslottery.com.tw/sportsbook/daily-coupons`。全程維持運彩登出。
- v4 原檔在 repo 的 `preview/phase1/scripts/lottery-capture-snippet.js`，開頭是 `(() => {`。請用含聯賽優惠券通知支援的版本。整份貼在 DevTools 主控台頂端下拉選單的 `www-talo-ssb-pr.sportslottery.com.tw/daily-coupons` 執行環境。勿選 `top`。貼好後，內嵌頁左上角會出現「運彩旁聽」面板。
- 代理只貼 hook、點公開賽事的日期／球種／聯賽列／分頁、下載檔案並交給匯入指令。全程禁止登入、投注、碰投注單、點廣告或使用付費服務。禁止用瀏覽器腳本、`curl` 或任何工具自行向 `/services/*` 或 notification 端點發請求、重送請求或新開通知連線。
- 完整擷取 JSON 一律留在 repo 外，禁止把 `/workspace/capture-v4-work/capture-v4-real.json` 或日常下載檔加入 Git。

## 2. 何時執行

- 建議每日台北時間（`Asia/Taipei`）**23:05** 開始，抓當晚仍可見的賽事和隔天已掛牌的賽事，目標在 **23:20 前**完成匯入並推送。這是 routine 的起始時段。若重點賽事在這之前開打，把該日的 routine 移到更早、已掛牌且尚未開賽的時段，並盡量在整點的第 23 分前完成推送。賽前快照會檢查每場的開賽時間與實際觀測時間，開賽後才看到的資料可能只留在原始快照。
- 匯入器預設只收 **30 分鐘內**的資料。檔齡從貼上 hook 時寫入的 `capturedAt` 算起，匯入也會檢查回應的 `observedAt`。下載或改檔名不會重設檔齡，下載後立即匯入。
- 現有 `preview-phase1-data` 每小時在 **`:23`** 排程，也有額外時段。工作開始後會從 `main` 取資料。若某輪取出 `main` 時還沒收到本次推送，由下一輪取用。`:23` 是排程時間，實際開始可能延後。routine 到匯入回報為止，由既有工作流繼續建置與發布。

## 3. 要點哪些球種和日期

貼好 hook 並完成第 7 節的通知判斷後才開始切換。第一輪先點一個非今天的日期，等 3–5 秒，再點回今天並等 3–5 秒，促使頁面取得本輪清單，避開貼上前已載入的快取。每天以台北日期為準，先處理今天，再由近到遠處理日期列上可選的後續日期。

每個日期依序選「籃球」`BKB`、「足球」`FBL`、「冰球」`HKY`、「網球」`TNS`、「美式足球」`UFB`，最後看其他當日頁面顯示有賽程的球種。球種與日期一律在 iframe 內的下拉選單和日期列操作。改外層網址切換球種時，iframe 不一定會重載。

每切一次日期、球種或分頁，等 3–5 秒，確認畫面顯示正確的日期與球種，再看左上角面板的「讀取」「訂閱」「已分類清單」「未分類」「推送」。面板是整批累計。「已分類清單」是清單筆數。推送增加只代表收到通知。畫面明確顯示沒有賽事時，記下該日期與球種並繼續。每個可見日期都要嘗試打開下表的三個聯賽優惠券。球種總表可能先顯示其他聯賽。在球種內找同名聯賽列，有「美國」群組時先展開。找不到時從 iframe 的左側球種入口循「美國」找同名聯賽。點聯賽標題或展開箭頭，仍無清單時點聯賽名稱連結。看到賽事但面板沒有增加，再點一場的賽事名稱或詳情。每次操作後等 3–5 秒。

| 球種 | 聯賽列名稱 | 聯賽資料與優惠券 |
| --- | --- | --- |
| 冰球 `HKY` | 國家冰球聯盟（NHL／美國職冰） | 聯賽 `25801`，導覽節點 `37696.1`，`Main - NHL`／`64236.1`。單場例 `4414`／`3512611.1`。 |
| 美式足球 `UFB` | 國家美式足球聯盟（NFL） | 聯賽 `20698`，導覽節點 `34794.1`，`Main - NFL`／`60055.1`。 |
| 籃球 `BKB` | 美國職籃（NBA） | 聯賽 `22064`，導覽節點 `34801.1`，`Main - NBA`／`60067.1`。 |

2026-12-06 的 v4 存檔已確認三筆導覽資料及 NFL 賽事清單。官網公開程式用 `idfwmarketgroup`（形如 `64236.1`）取得 `eventGroup`，也有 `eventGroupAdvanced` 和 `prematchEventGroupWithCategories`。有分頁的賽事優惠券元件使用 `pagedEventGroupByTournament`，ID 格式為 `起始YYYYMMDDHHmm/結束YYYYMMDDHHmm/ALL/每頁場數/從0起算頁碼/idfwmarketgroup`。單場詳情用 `event` 和 `idfoevent`。這些欄位只供核對擷取結果。NHL、NBA 的優惠券賽事回應仍待實際點擊回讀。

## 4. 如何翻頁通過 `_TOKEN_`

1. 球種總表與 NHL、NFL、NBA 的個別優惠券都要翻頁。有「下一頁」或「顯示更多」就點，有頁碼就依序點。每日賽事有自動載入模式，沒有按鈕時捲到清單最下方。每次等 3–5 秒，確認頁碼或賽事內容確實前進，再看面板計數。
2. 遇到 `_TOKEN_`，繼續用畫面翻頁，直到該清單不再含 `_TOKEN_`，或面板有明確的完整提示。目前這份 v4 面板顯示計數和容量警告，沒有獨立的「完整」燈號。可先看畫面已到末頁，再核對下載檔中對應清單的 `listIncomplete` 和 `payload.data` 裡的 `_TOKEN_`，以及匯入輸出的 `incomplete`。
3. 若畫面已看完或下一頁一直無法前進，檔內仍有 `_TOKEN_`，記下日期、球種和聯賽，標為「清單未確認完整」。保留已讀到的賽事供匯入。末頁不帶標記時，仍要確認檔案保有前頁的賽事。若翻頁反覆造成前頁內容消失，照第 5 節回報重測或修程式。`_TOKEN_` 本身不算一場賽事。

台北 2026-12-07 的 v4 足球首批是通知 `eventListBySportTypeDay` 的 `FBL/20261207/0/20/D`，包含 20 場和 `_TOKEN_`。公開設定每頁 20 場，`loadMoreMode` 是 `auto`。請捲到足球清單最底端並等下一頁，直到頁面到末頁。足球日期總表走訂閱時，HTTP 200 只有 `version` 也是正常現象。完整清單可以晚一點從通知到達。若總表沒有足球賽事列但畫面明明有比賽，試用左側「足球 → 國家 → 聯賽」打開賽前優惠券，再逐頁取得賽事。確認每個日期至少有一筆 `FBL` 賽事，並分開記錄是否翻完。

## 5. 那 28 則未保存的推送

已核對的真實檔是 `/workspace/capture-v4-work/capture-v4-real.json`（`schema: 3`）。原檔 `days` 只有 2026-12-07 `FBL` 的 `refreshed` 推送清單。另有 7 筆成功的 `MATCHESCOUPON` `content/get` 回應，涵蓋 NFL、德國及奧地利冰球等賽事。其 `data.events` 已由匯入器依每場 `idfosporttype` 與台北時間的 `tsstart` 拆出球種和日期。

清單通知走 WebSocket `/notification/listen/.../websocket`。v4 會自動接上頁面的新連線，這次實測自動接上 7 條。`notification.messages=29`，計入所有帶 `data` 陣列的 `CONTENT_CHANGES`。當時的 v4 先用可辨識的每日清單代號篩選保留至 `pushes` 的本文，再只把 `changeType: refreshed` 的完整重送當成清單寫入 `days`。同一類清單代號的增量若被存入 `pushes`，目前只供診斷。本次 `pushes` 實際只存 1 則 `refreshed` 清單。其餘 28 則本文沒有保存，無法確認各則內容或重播增量。repo 現行 v4 也會保存上述公開優惠券代號的完整重送。

- **每日匯入**使用可辨識的完整重送和成功的公開清單／優惠券回應。有賽事可匯入時，29 則計數與 1 則已存推送的落差本身無須補抓。
- **必須重測**的情況包括畫面明明有賽事，但切日期、球種、翻頁並依第 7 節處理後，匯入摘要仍反覆缺少對應的球種或日期。官網若更換 iframe、清單代號或回應結構，也要重新確認 v4 有沒有抓到實際賽事。重測記下台北時間、缺少的日期與球種、面板計數和匯入摘要。
- **必須改程式**的情況包括重測確認 v4 無法辨識新格式、翻頁持續漏掉前頁，或可用賽事已保存在檔內卻無法被匯入器正確還原。若日後要追每次盤口變動，要改 hook 保存可重播的增量及其順序，並讓下游以完整快照為基準套用更新。舊檔缺少的 28 則無法事後補回。

## 6. 匯入指令、檔齡與衝突規則

站主把 routine 的終端工作目錄指到 repo `101` 的乾淨 `main`。這台箱子可用已核對的 `/workspace/capture-v4-work/live-import`。若日後搬移，將第 8 節的路徑換成實際的 `101` 工作目錄。`origin` 指向 `yaoshengmarketing-prog/101`，Git 存取由站主事先設定好。執行前用 `git branch --show-current` 和 `git status --porcelain` 核對分支與工作目錄。

```bash
node preview/phase1/scripts/fetch-lottery-lines.mjs --input <capture.json> --commit
```

把 `<capture.json>` 換成本次下載檔的完整路徑。`--input` 必須保留，已知需要離線匯入超齡檔時可加 `--max-age-minutes <分鐘>`，例如 `--max-age-minutes 60` 用來接受 60 分鐘內的檔案。例行資料超齡時優先重新旁聽。勿加 `--source`、勿省略 `--input`，也勿在這輪執行會另外取數的 NFL 腳本或建置腳本。

`--commit` 會先同步 `origin/main`。有資料變更時，它會在 `main` 提交並推送「更新台灣運彩盤口 <日期>」。沒有變更時可以成功結束而沒有新提交。請看終端結束碼、輸出的 `sports`／`byDate`／`changedFiles`／`incomplete` 和 Git 推送結果。若推送失敗，特別留意本機可能已經有提交，或正在 rebase。記下錯誤和 `git status --short --branch`，保留現場交站主處理，勿強推、重設分支或盲目重跑。

- **足球**的 `football/official-odds-snapshots.json` 只有在運彩官網快照的 `capturedAt` 嚴格晚於現有戰情室快照時，才以官網快照覆寫戰情室快照。已有較新或同時刻的戰情室快照會保留。匯入後，頁面建置仍可能再問戰情室。戰情室當下有線時，頁面用戰情室盤口，官網快照當備援。
- **NBA** 只將成功配對 ESPN 賽程的「美國職籃」場次寫成頁面盤口快照。12 月 6 日 v4 有 NBA 導覽回應和其他 `BKB` 聯賽的賽事，需重新走「美國職籃」優惠券以取得 NBA 報價。
- **冰球頁**從 `lottery-raw` 按台北開賽日與主客配對 NHL。即使只有單場詳情，也可以離線匯入。12 月 6 日的 v3 詳情檔可配對 12 月 7 日 04:00 的聖荷西鯊魚客場對匹茲堡企鵝，編號 `4414`。
- **NFL** 的 `UFB` 場次先寫到 `preview/phase1/data/lottery-raw/`。匯入器再離線將可用的 NFL 盤口寫入 `odds-history/nfl-<球季>.json`，由 `preview-phase1-data` 下一輪建置取用。已存在時，只接受賽前且 `lastObservedAt` 嚴格晚於 history `capturedAt` 的快照。同時刻、較舊、任一側缺有效時間的既有場次會保留。更新保留開盤及優惠券沒帶回的玩法。NFL 頁的盤口更新時間使用該場的觀測時間。

## 7. 失敗處理

### 接上貼 hook 前已開的通知連線

1. **貼好 hook、第一次切日期之前**，讀面板的「推送」與括號內「已接上 N 條」。若是「推送 0（已接上 0 條）」就執行下面的接線指令。下載檔的 `notification.existing === 0` 且本輪缺清單、推送為 0 時，回到同一 iframe 執行。切換後若足球或某日畫面有賽事，等 3–5 秒該球種／日期仍沒有增加，推送仍為 0，也要在補抓前檢查既有連線。
2. 已看見「推送」至少 1 則，或該球種／日期的有效清單已由 `get` 抓到，這次可跳過接線。推送數包含非賽事清單通知，仍須逐日核對賽事內容。先完成第一步的開場檢查，再按各日期的實際缺口復查。
3. 在 DevTools **Console 頂端執行環境**選 `www-talo-ssb-pr.sportslottery.com.tw/daily-coupons`（或該 iframe 當前的賽事路徑），避開 `top`。執行 `queryObjects(WebSocket)`。DevTools 會在 Console 顯示目前執行環境找到的實例陣列。 [Chrome DevTools 指令說明](https://developer.chrome.com/docs/devtools/console/utilities/#queryobjects)
4. 在陣列結果上按右鍵選 **Store as global variable**（儲存為全域變數）。若 Console 顯示 `temp1`，執行下方指令。名稱若為 `temp2` 等，用實際名稱。傳入整個陣列，hook 會過濾掉非通知用途和已關閉的連線。Chrome 156 實測 `queryObjects(WebSocket)` 的 JavaScript 求值是 `undefined`，所以直接指定給變數、加 `await` 或直接傳入 `接上通知` 都不能取得它顯示的陣列。若代理無法操作右鍵選單，記為「無法附接既有連線」，繼續用正常頁面操作補抓。 [V8 查詢實作](https://chromium.googlesource.com/v8/v8/+/5f3ff431ec582b70f85ed47cf8d9c9ba8e7df1c4/src/inspector/v8-console.cc)

   ```js
   document.getElementById('lottery-capture-v4').接上通知(temp1)
   ```

5. 核對 Console 回傳「已接上 N 條通知連線」。面板與下載檔的 `notification.connections` 是總數，`notification.existing` 只計手動接上的既有連線。再次傳入相同連線不會重複旁聽。仍為 0 時，確認 Console 環境與是否重載過 iframe，記錄結果。接線後用頁面正常切日期／球種，等 3–5 秒，回看之前缺的日期。
6. v4 實錄的足球清單由推送取得，接上的是 hook 貼好後偵測到的通知連線。v5 的 `existing`、`connections`、`messages` 全為 0，檔內沒有足球清單。既有 socket 只會從接線後開始旁聽，接線前已送到頁面的資料要靠正常切換重新載入。

| 現象 | 當輪怎麼做 |
| --- | --- |
| 面板沒出現，或切日期後各項計數仍全是 0 | 確認 Console 執行環境與左上角面板。iframe 重載後要在新的環境貼 hook。若必須離開目前頁面，先下載已有資料。 |
| HTTP 403 或 `Just a moment...` | 保留成功回應，記下 `calls[].id`、路徑種類、`status` 與新版的 `request.contentIds`。若整頁被擋或正常操作仍拿不到有效賽事，保存已有檔案並停止當輪。維持登出，勿連續重載、重送請求或繞過驗證。 |
| HTTP 200 含 `CONTENT_NOT_FOUND` | 核對 `request.contentIds`。若是 `sportTypeByDate`，它只代表該日期的球種選單查詢結果。若畫面有足球賽事，確認對應的 `eventListBySportTypeDay` 訂閱和通知，或用左側聯賽路徑補抓。 |
| `days` 筆數少 | 看面板的「日期 球種 場數」，再用下載檔核對 `days[].payload.data` 的實際賽事。成功的 `MATCHESCOUPON` 回應和保留的完整通知可由離線匯入器補回。區分畫面無賽事、有賽事但只拿到導覽或單場、以及已取到首批但尚未翻完。 |

## 8. 逐步清單（給瀏覽器代理逐字執行）

1. 用維持登出的瀏覽器開啟 `https://www.sportslottery.com.tw/sportsbook/daily-coupons`，等公開賽事 iframe 出現。
2. 開啟 DevTools 的 Console，在頂端執行環境下拉選 `www-talo-ssb-pr.sportslottery.com.tw/daily-coupons`，勿選 `top`。
3. 讀取目前版本 repo 的 `preview/phase1/scripts/lottery-capture-snippet.js`。確認第一行是 `(() => {`，把整份貼入該 Console 執行。
4. 確認 iframe 左上角出現「運彩旁聽」。**還沒切日期時**就核對「推送」和「已接上」數字。若推送為 0 且已接上 0 條，立即按第 7 節在同一 iframe 執行 `queryObjects(WebSocket)` 和「接上通知」，記下回傳的連線數。
5. 在 iframe 日期列點一個非今天的日期，等 3–5 秒並看面板。再點回今天等 3–5 秒。若今天是唯一可選日，記下後繼續。
6. 選「籃球」，打開「美國職籃」的賽事清單（`Main - NBA`／`60067.1`）。點實際聯賽列或展開箭頭，必要時從「籃球 → 美國 → 美國職籃」進入。等 3–5 秒後核對清單和實際賽事數，翻到末頁。只有聯賽導覽或點到一場詳情時，記為「未收到完整 NBA 清單」。
7. 選「足球」，等 3–5 秒，捲到清單底部逐頁等候。確認面板有該日期的 `FBL` 場數。若畫面有賽事但該日期仍沒有 `FBL` 賽事，照第 7 節檢查通知，用 iframe 日期列再切一次，並試左側「足球 → 國家 → 聯賽」的公開優惠券。成功須在檔內讀到至少一筆該日 `idfosporttype: FBL` 的賽事。只有球種導覽、訂閱回應 `version`、或計數增加而沒足球賽事時記為「未取得」。有 `_TOKEN_` 又沒下一頁時記為「部分取得」。
8. 選「冰球」，打開「國家冰球聯盟」的賽事清單（`Main - NHL`／`64236.1`／聯賽 `25801`），必要時從「冰球 → 美國 → 國家冰球聯盟」進入。等待並翻頁；用賽事列的聯賽欄核對，奧地利／德國冰球聯賽是其他賽事。單場備援可點聖荷西鯊魚對匹茲堡企鵝（`4414`／`3512611.1`）等賽事。
9. 選「網球」並翻總表。再選「美式足球」，打開「國家美式足球聯盟」賽事清單（`Main - NFL`／`60055.1`）。等 3–5 秒並翻到末頁。其餘畫面有賽程的球種也依序切換、等待、翻頁。
10. 依序切換下一個可見台北日期並重做第 6–9 步。每次等 3–5 秒。記下各日期、球種的畫面場數、擷取場數及分頁狀態。NBA／NHL／NFL 各自核對至實際賽事，足球逐日記成功／部分／未取得／畫面無賽事。遇到 403 照第 7 節。
11. 按「下載 capture.json」，等本輪下載完成。檔案存在 repo 外，例如 `/workspace/capture-v4-work/downloads/capture-v4-YYYY-MM-DD-HHMMSS.json`，時間戳使用台北下載時間。核對 `schema: 3`、`capturedAt`、`days`、`details`、`calls`、`pushes`、`notification` 及分頁標記。確認走過的各日期有沒有各球種的實際賽事。
12. 在有這版腳本及本機賽程資料的 repo 執行下方試跑。預設檔齡上限為 **30 分鐘**，從貼 hook 的 `capturedAt` 算；已知的歷史檔重現可加 `--max-age-minutes 240`。把路徑換成本輪下載檔。用 `--json` 可取得同一份摘要的機器可讀版。

    ```bash
    node preview/phase1/scripts/fetch-lottery-lines.mjs --input "/workspace/capture-v4-work/downloads/capture-v4-YYYY-MM-DD-HHMMSS.json" --dry-run
    ```

13. 核對每個球種／日期的 `captured`（去重後）、`rawStored`（實際會更動的 raw 場數）、`matched`（可對到本機頁面賽程或既有 NFL 歷史）、NFL 的 history 更新數、足球／NBA 的覆蓋或保留情形、`incomplete` 和退出碼。NBA／足球成功配對時直接規劃其專屬快照，配對成功也可能沒有 raw 寫入。NBA 每個市場會各自比較兩個來源的觀測時間，原戰情室紀錄與 `odds-history` 都會保留。較舊觀測也可能補入 NBA 的時間序列。只做測試時到這裡結束。正式匯入由負責匯入的人依第 6 節另行完成。
14. 回報台北擷取時間、檔案路徑、每日各球種場數、足球完成度、NBA／NHL／NFL 擷取與配對結果、通知連線數、403 的 callId 和可讀到的代號、`_TOKEN_` 缺口與試跑結果。
