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

貼好 hook 後才開始切換。第一輪先點一個非今天的日期，等 3–5 秒，再點回今天並等 3–5 秒，促使頁面取得本輪清單，避開貼上前已載入的快取。每天以台北日期為準，先處理今天，再由近到遠處理日期列上可選的後續日期。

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

已核對的 2026-12-07 `FBL` 推送含 `_TOKEN_`，所以那天真實檔的足球場數可能不完整。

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

`--commit` 會先同步 `origin/main`。有資料變更時，它會在 `main` 提交並推送「更新台灣運彩盤口 <日期>」。沒有變更時可以成功結束而沒有新提交。請看終端結束碼、輸出的 `sports`／`byDate`／`files`／`incomplete` 和 Git 推送結果。若推送失敗，特別留意本機可能已經有提交，或正在 rebase。記下錯誤和 `git status --short --branch`，保留現場交站主處理，勿強推、重設分支或盲目重跑。

- **足球**的 `football/official-odds-snapshots.json` 只有在運彩官網快照的 `capturedAt` 嚴格晚於現有戰情室快照時，才以官網快照覆寫戰情室快照。已有較新或同時刻的戰情室快照會保留。匯入後，頁面建置仍可能再問戰情室。戰情室當下有線時，頁面用戰情室盤口，官網快照當備援。
- **NBA** 只將成功配對 ESPN 賽程的「美國職籃」場次寫成頁面盤口快照。12 月 6 日 v4 有 NBA 導覽回應和其他 `BKB` 聯賽的賽事，需重新走「美國職籃」優惠券以取得 NBA 報價。
- **冰球頁**從 `lottery-raw` 按台北開賽日與主客配對 NHL。即使只有單場詳情，也可以離線匯入。12 月 6 日的 v3 詳情檔可配對 12 月 7 日 04:00 的聖荷西鯊魚客場對匹茲堡企鵝，編號 `4414`。
- **NFL** 的 `UFB` 場次先寫到 `preview/phase1/data/lottery-raw/`。匯入器再離線將可用的 NFL 盤口寫入 `odds-history/nfl-<球季>.json`，由 `preview-phase1-data` 下一輪建置取用。已存在時，只接受賽前且 `lastObservedAt` 嚴格晚於 history `capturedAt` 的快照。同時刻、較舊、任一側缺有效時間的既有場次會保留。更新保留開盤及優惠券沒帶回的玩法。NFL 頁的盤口更新時間使用該場的觀測時間。

## 7. 失敗處理

| 現象 | 當輪怎麼做 |
| --- | --- |
| 面板沒出現，或切日期後各項計數仍全是 0 | 確認 Console 選對 `www-talo-ssb-pr.sportslottery.com.tw/daily-coupons`，檢查內嵌頁左上角是否有面板。若貼錯環境、頁面或 iframe 剛重載，切回正確 iframe 再貼完整 v4。面板已存在時先切另一個日期再切回來，每次等 3–5 秒。畫面有賽事但計數仍全是 0，就記錄失敗，勿送空檔匯入。若必須重載，先下載已收到的資料。 |
| 「訂閱」增加，但「推送」一直為 0 | 先等完正常的日期、球種切換。只有推送仍為 0 時，才在同一 iframe 的 DevTools Console 執行 `queryObjects(WebSocket)`。在結果上按右鍵選「儲存為全域變數」（Store as global variable），確認產生的名稱為 `temp1`，再執行 `document.getElementById('lottery-capture-v4').接上通知(temp1)`。若 DevTools 配的是 `temp2` 等名稱，改用實際名稱。這只接上既有連線。再切日期並等 3–5 秒，看推送是否增加。若恢復，回到先前有賽事但沒抓到的日期與球種再看一次。即使推送仍為 0，有成功的清單或優惠券回應仍可匯入，並在回報註記。 |
| 出現 HTTP 403 或 `Just a moment...` | 驗證頁不是賽事資料。個別回應是 403、公開清單仍能正常操作時，保留其他有效回應並註記缺口。整頁被擋或拿不到有效賽事資料時，保存已有擷取檔並停止當輪。勿連續重載、重送請求、繞過驗證或登入。 |
| 下載後 `days` 仍很少 | `days` 少時先看 `unclassified` 和 `calls`。成功的 `MATCHESCOUPON` `content/get` 仍可由匯入器補回。確認有有效賽事後再匯入，對照摘要的 `sports`／`byDate` 和 `incomplete`，並區分畫面沒有賽事、分頁未完整和畫面有賽事卻未被擷取。完全沒有有效賽事時跳過匯入，回報畫面狀態。已匯入但有缺口時保留本次檔案，照第 5 節處理。 |

## 8. 逐步清單（給瀏覽器代理逐字執行）

1. 用維持登出的瀏覽器開啟 `https://www.sportslottery.com.tw/sportsbook/daily-coupons`，等公開賽事的內嵌頁出現。
2. 開啟 DevTools 的 Console，在頂端執行環境下拉選 `www-talo-ssb-pr.sportslottery.com.tw/daily-coupons`，勿選 `top`。
3. 讀取本機 `/workspace/capture-v4-work/live-import/preview/phase1/scripts/lottery-capture-snippet.js`，確認第一行是 `(() => {`，把整份內容貼入該 Console 並執行。
4. 確認 iframe 左上角出現「運彩旁聽」。若面板缺失或整頁出現驗證頁，照第 7 節處理。
5. 在 iframe 日期列點一個非今天的日期，等 3–5 秒並看面板。若今天是唯一可選日，記下情況後繼續。
6. 點回今天，等 3–5 秒，看畫面日期與面板。
7. 選「籃球」並翻球種總表。**打開「美國職籃」NBA 優惠券**（`Main - NBA`、`60067.1`）。點該聯賽列或其展開箭頭，等 3–5 秒看面板的「已分類清單」或「未分類」是否增加。用下一頁、頁碼、顯示更多或捲到清單底部翻頁，直到沒有 `_TOKEN_` 或已到末頁。
8. 選「足球」並翻總表。再選「冰球」並翻總表。**打開「國家冰球聯盟」NHL 優惠券**（`Main - NHL`、`64236.1`、`idfotournament: 25801`）。等 3–5 秒看面板，翻頁至沒有 `_TOKEN_` 或已到末頁。需要單場備援時點賽事名稱，例如聖荷西鯊魚對匹茲堡企鵝（`4414`／`3512611.1`）。
9. 選「網球」並翻總表。再選「美式足球」並翻總表。**打開「國家美式足球聯盟」NFL 優惠券**（`Main - NFL`、`60055.1`），等 3–5 秒看面板，再翻頁至沒有 `_TOKEN_` 或已到末頁。
10. 確認三個聯賽都獨立打開。若球種總表沒有「國家冰球聯盟」、美國職籃或 NFL，在同球種展開「美國」後點對應聯賽列，或從 iframe 左側球種入口循「美國 → 聯賽名稱」進入。每次等 3–5 秒。如畫面有賽事但面板沒增加，點一場名稱或詳情再等。記下各聯賽有無賽事、擷取及末頁狀態。其餘有賽程的球種也依序切換、等待和翻頁。
11. 由近到遠點下一個可見日期，各等 3–5 秒，再重做第 7–10 步，直到所有可見的後續日期都走完。
12. 若面板全 0、訂閱增加但推送一直是 0，或讀取遇到 403，按第 7 節處理。需要再切日期或球種時，都用 iframe 內的控制項。
13. 按面板的「下載 capture.json」，等瀏覽器顯示本次下載完成。若瀏覽器自動在檔名加序號，以這一輪剛完成的下載為準。無資料可下載時跳到第 19 步。
14. 將本次檔案存為 `/workspace/capture-v4-work/downloads/capture-v4-YYYY-MM-DD-HHMMSS.json`，時間戳用台北下載時間。第一次可建立 `downloads` 目錄。
15. 確認路徑在 repo 外、檔案可讀且 JSON 的 `schema` 為 `3`，核對 `capturedAt`、`days`、`details`、`calls`、`unclassified` 與分頁標記。用賽事的 `tournamentname` 或 `idfotournament` 確認三個聯賽各有實際賽事。完全沒有有效賽事時跳到第 19 步。
16. 在終端執行 `cd /workspace/capture-v4-work/live-import`，用 `git branch --show-current` 確認是 `main`，用 `git status --porcelain` 確認沒有輸出。檢查不通過就保留檔案並跳到第 19 步。
17. 執行 `node preview/phase1/scripts/fetch-lottery-lines.mjs --input "/workspace/capture-v4-work/downloads/capture-v4-YYYY-MM-DD-HHMMSS.json" --commit`，用本次檔案的真實檔名取代 `YYYY-MM-DD-HHMMSS`，依第 6 節處理檔齡。
18. 等終端結束，核對結束碼、`sports`、`byDate`、`incomplete` 和推送結果。若有新提交且推送成功，用 `git log -1 --oneline` 記下提交編號。
19. 回報台北擷取時間、檔案路徑、各日期與球種的結果、NHL／NFL／NBA 各自是否看到賽事和擷取結果、仍有 `_TOKEN_` 或 403 的位置，以及匯入結果（已推送／無變更／有缺口／失敗／跳過），然後結束這輪。
