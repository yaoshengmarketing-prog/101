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

## 7. 失敗處理與第二輪實錄

### 接上貼 hook 前已開的通知連線

1. 在 DevTools Console 頂端下拉選 **`sportsbook (daily-coupons) www-talo-ssb-pr.sportslottery.com.tw`**，避開同一清單中的兩個 `top`。凡需輸入面板按鈕名稱（例如「收合」「下載 capture.json」）或 `接上通知` 等 hook 中文方法名，一律從剪貼簿貼上（本機用 `xclip`）。手打會丟字。
2. **貼好 hook 後、第一次切日期前**先看「推送／已接上」。若顯示「推送 0（已接上 0 條）」，在同一個 Console 執行 `queryObjects(WebSocket)`。在輸出的陣列上按右鍵選 **Store as global variable**，再貼上下方指令。用 Chrome 實際顯示的變數名稱替換 `temp1`。Chrome 的 JavaScript 求值是 `undefined`，勿對查詢賦值、加 `await` 或直接傳給 `接上通知`。傳入整個陣列後，hook 會過濾非通知用途與已關閉的連線。 [Chrome DevTools 指令說明](https://developer.chrome.com/docs/devtools/console/utilities/#queryobjects) [V8 查詢實作](https://chromium.googlesource.com/v8/v8/+/5f3ff431ec582b70f85ed47cf8d9c9ba8e7df1c4/src/inspector/v8-console.cc)

   ```js
   document.getElementById('lottery-capture-v4').接上通知(temp1)
   ```

3. 核對回傳的「已接上 N 條通知連線」。`notification.connections` 是總數，`notification.existing` 是手動接上的既有連線數。重複附接同一連線只會計一次。右鍵選單無法操作或核對環境後仍為 0 時，記錄結果並繼續用頁面補抓。接線後只能收到後續通知，先前的清單要靠正常切日期或球種重新載入。推送計數涵蓋其他通知，仍須核對實際賽事。

| 現象 | 當輪怎麼做 |
| --- | --- |
| 面板沒出現，或切日期後各項計數仍是 0 | 確認 Console 執行環境與 iframe 左上角面板。iframe 重載後要在新環境貼 hook。必須離開頁面時，先下載已有資料。 |
| 日期、球種或聯賽列點不到 | 先按面板「收合」再點。起手切換用日期列上第一個非今天的日期，也就是今天之後的下一個標籤（明天），等 3–5 秒再切回今天。 |
| 點球種後找不到目標賽事，或聯賽列被收起 | 球種選單本身會載入聯賽清單，先等 3–5 秒看該日期、球種的場數。只有場數沒增加，或畫面有導覽但缺目標聯賽賽事時，才展開聯賽列。已展開且有目標賽事的列再點會收起。逐日確認「美國職籃」（`Main - NBA`／`60067.1`）及「國家冰球聯盟」（`Main - NHL`／`64236.1`）已打開，也必須選「美式足球」並確認「國家美式足球聯盟」（`Main - NFL`／`60055.1`）已打開。 |
| 足球清單仍有 `_TOKEN_` | 在 **iframe 內的足球賽事列表捲到最底部**，等 3–5 秒看面板場數與分頁，重複到 `_TOKEN_` 消失或已到末頁。勿捲外層頁面。核對下載檔的 `listIncomplete` 和 `payload.data`，末頁仍有缺口時記為「部分取得」。 |
| 畫面有足球賽事，但該日期沒有 `FBL` 場次 | 等 3–5 秒。若推送與已接上仍為 0，先複查通知接線，再切日期補抓。也可從 iframe 左側「足球 → 國家 → 聯賽」開啟優惠券。英格蘭的 Premier League 在畫面上叫「超級聯賽」。 |
| HTTP 403 或 `Just a moment...` | 保留成功回應，記下 callId（`calls[].id`）、路徑種類、`status` 和可讀到的 `request.contentIds`。畫面仍有有效賽事就繼續。整頁被擋或正常操作仍無法取得賽事時，下載已有資料並結束本輪。維持登出，勿重送請求或繞過驗證。 |
| HTTP 200 含 `CONTENT_NOT_FOUND` | 核對 `request.contentIds`。`sportTypeByDate` 是當日球種選單查詢。畫面有足球賽事時，確認對應的 `eventListBySportTypeDay` 訂閱與通知，或從左側聯賽路徑補抓。 |
| `days` 筆數少，或匯入試跑顯示缺場 | 核對面板的「日期 球種 場數」及 `days[].payload.data` 的實際賽事。成功的 `MATCHESCOUPON` 回應和保留的完整通知也可供匯入。用第 8 節的 `--dry-run` 核對 `captured`、`matched` 與 `incomplete`。預設檔齡上限是從 `capturedAt` 起算的 30 分鐘，超齡時重新旁聽。 |

### 第二輪實錄

- 原檔 `/workspace/capture-v4-work/downloads/capture-v4-2026-12-07-004700.json`，副本 `/workspace/capture-v4-work/capture-v6-run2.json`。兩檔皆為 `schema: 3`，`capturedAt: 2026-12-06T16:42:37.395Z`，`taipeiToday: 2026-12-07`。
- `notification.existing=1`、`connections=1`、`messages=74`，`pushes` 有 14 則。
- 已分類的 NHL 優惠券 `Main - NHL`／`64236.1` 有 6 場（4414、4421、4425、4426、4429、4432），NBA 優惠券 `Main - NBA`／`60067.1` 有 7 場。這補上了第 3、6 節首輪紀錄中待驗證的清單。
- 已取得台北日期 2026-12-07 至 2026-12-09 的足球賽事。12/07 仍有 `_TOKEN_` 缺口，`captured` 為 20。代理漏點「美式足球」，因此本輪無 `UFB`。
- 有兩筆 Cloudflare 403，callId 8（`get`）與 78（`subscribe`），本輪仍取得上述清單。

## 8. 逐步清單（給瀏覽器代理逐字執行）

用登出的瀏覽器旁聽公開賽事，下載到 repo 外，再做離線匯入試跑。Console 只貼 v4 hook 與下方既有通知接線指令。全程不登入、不投注、不碰投注單，也不自行呼叫 `/services/*` 或 `/notification/*`、重送請求或新開通知連線。

1. 開啟 `https://www.sportslottery.com.tw/sportsbook/daily-coupons`。等公開賽事 iframe 載入後，在 DevTools 的 Console 頂端下拉選單選 **`sportsbook (daily-coupons) www-talo-ssb-pr.sportslottery.com.tw`**。避開同一清單中的兩個 `top`。
2. 從 repo 複製整份 `preview/phase1/scripts/lottery-capture-snippet.js`（第一行是 `(() => {`），貼入該 Console 執行。確認 iframe 左上角出現「運彩旁聽」。若面板未出現或 iframe 重載，重新確認執行環境再貼 hook。凡需輸入中文按鈕名稱或 hook 方法名，例如「接上通知」「收合」「下載 capture.json」，一律從剪貼簿貼上（本機用 `xclip`）。手打會丟字。
3. **第一次切日期前**先看面板的「推送／已接上」。若顯示「推送 0（已接上 0 條）」，在同一 Console 執行 `queryObjects(WebSocket)`。在輸出的陣列上按右鍵選 **Store as global variable**，把整個陣列存成全域變數。若 Chrome 顯示 `temp1`，貼上下方指令。若顯示其他名稱，換成實際名稱。Chrome 對 `queryObjects(WebSocket)` 的求值是 `undefined`，勿賦值、加 `await` 或直接把查詢當作參數。核對回傳的已接上條數。右鍵選單無法操作或確認執行環境後仍接不上時，記下結果，繼續用頁面補抓。

   ```js
   document.getElementById('lottery-capture-v4').接上通知(temp1)
   ```

4. 每次操作 iframe 裡的日期、球種或聯賽列之前，若面板已展開，先按「收合」避免擋住點擊。要看場數時再按「展開」。在 iframe 日期列先點第一個非今天的日期（今天後的下一個標籤，也就是明天），等 3–5 秒，再點回今天等 3–5 秒。今天若是唯一可選日，直接繼續。
5. 每個日期依序選「籃球」「足球」「冰球」「網球」「美式足球」，最後處理其他畫面有賽程的球種。從 iframe 的球種選單切換，每次等 3–5 秒，再看面板該日期、球種的場數是否增加。球種選單本身就會載入聯賽清單。只有場數沒增加，或有導覽但仍缺目標聯賽的實際賽事時，才展開該聯賽列。已展開且有目標賽事的列保持原狀，再點可能會收起。
6. 逐日確認三個聯賽優惠券都已打開。籃球看「美國職籃」（`Main - NBA`／`60067.1`），冰球看「國家冰球聯盟」（`Main - NHL`／`64236.1`），**務必選「美式足球」**並確認「國家美式足球聯盟」（`Main - NFL`／`60055.1`）已打開。找不到聯賽列時，從 iframe 左側對應球種進「美國」再找聯賽。確認各優惠券有實際賽事。球種總表和優惠券有頁碼、「下一頁」或「顯示更多」就逐頁操作，每次等 3–5 秒。畫面顯示無賽事時記下該日與球種。
7. 足球有賽事時，在 **iframe 內的足球賽事列表捲到最底部**，等 3–5 秒看面板場數與分頁。若仍有 `_TOKEN_`，重複到標記消失或已到末頁。勿捲外層頁面。到末頁仍有缺口就記為「部分取得」。若畫面有賽事但該日 `FBL` 場數仍為 0，推送與已接上也為 0 時先重查第 3 步，再切日期補抓。必要時從 iframe 左側「足球 → 國家 → 聯賽」打開公開優惠券。英格蘭的 Premier League 在畫面上叫「超級聯賽」。
8. 由近到遠切到每個後續可選日期，等 3–5 秒，重做第 5–7 步。若遇到單筆 HTTP 403，記下 callId、`get` 或 `subscribe` 等路徑種類，以及可讀到的代號。畫面仍有有效賽事就繼續，整頁被擋或正常操作仍取不到賽事時，下載已有資料並結束本輪。
9. 展開面板，按「下載 capture.json」，把本輪檔案留在 repo 外，例如 `/workspace/capture-v4-work/downloads/capture.json`。核對 `schema: 3`、`capturedAt`、`days`、`details`、`calls`、`pushes`、`notification` 與 `listIncomplete`。逐日核對 NBA／NHL／NFL 是否有實際賽事，並記下足球為成功、部分取得、未取得或畫面無賽事。
10. 在有 v4 腳本和本機賽程資料的 repo `101` 執行下方指令。把 `--input` 路徑換成本輪下載檔。預設檔齡上限 **30 分鐘**，從貼 hook 的 `capturedAt` 算起。超齡時重新旁聽。

    ```bash
    node preview/phase1/scripts/fetch-lottery-lines.mjs --input "/workspace/capture-v4-work/downloads/capture.json" --dry-run
    ```

11. 回報台北擷取時間、檔案路徑、各日期與球種的 `captured`、`rawStored`、`matched` 場數、NFL history 更新數、NBA／足球快照覆蓋或保留情形、`incomplete`、通知連線數、403 與 `_TOKEN_` 缺口，以及試跑退出碼。
