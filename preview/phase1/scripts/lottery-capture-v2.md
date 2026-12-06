# 運彩公開賽事旁聽與離線匯入

**要匯入 12/06 已下載的 v4 檔，不必重測，用現有 `capture-v4-real.json` 即可。** 新版匯入器會從檔案的 7 筆未分類優惠券補出 30 場，加上足球推送的 20 場，共 50 場。下次需要擷取新資料時，再使用更新後的 v4 片段。

## v4 擷取步驟

1. 用 Chrome 開啟官網的每日賽事，維持登出。打開開發人員工具的「主控台」，在頂端執行環境下拉選單選 **`www-talo-ssb-pr.sportslottery.com.tw/daily-coupons`** 內嵌頁。請避開標成 `top` 的外層網頁。 [官網每日賽事](https://www.sportslottery.com.tw/sportsbook/daily-coupons)
2. 把 v4 片段整份貼到主控台，按 Enter。內嵌頁左上角會出現「運彩旁聽」。看不到時，先捲到內嵌頁頂端，或看主控台是否出現「運彩旁聽已開啟」。 [v4 片段](./lottery-capture-snippet.js)
3. **先點一個非今天的日期，再點回今天**。接著依序切換籃球、足球、冰球，再試網球、美式足球或排球。每次切換後等 **3–5 秒**，看看「各路徑呼叫數」或「推送」有沒有增加。「貼上後才開始記錄」，所以已載入的畫面不會補進檔案。官網也可能直接使用剛才的清單，只點同一天可能不會再查一次。
4. 如果路徑呼叫數有增加，但「已分類清單」仍是 **0**，按「下載 capture.json」並把檔案帶回。檔案裡有 `calls`，可查哪個路徑有回應。如果所有數字都一直是 0，也請下載。要幫忙找原因時，到開發人員工具「網路」分頁看看切換時有沒有 `content/subscribe`，或通知連線 `notification/listen` 有沒有新訊息。記下路徑、狀態與時間即可。
5. 完成後按「下載 capture.json」。整頁重載或換分頁前也先下載。新頁載入後重新貼上，已下載的檔案可分批匯入。

### 訂閱有增加、推送一直是 0

官網可能早就接上通知。先照第 4 步下載，再留在同一個內嵌頁主控台試下列操作。這組操作只把新的清單通知交給面板。

1. 在主控台輸入 `queryObjects(WebSocket)`。在列出的結果陣列按右鍵，選「儲存為全域變數」。Chrome 會顯示名稱，例如 `temp1`。
2. 貼上 `document.getElementById('lottery-capture-v4').接上通知(temp1)`。若 Chrome 顯示不同的變數名稱，把 `temp1` 換成畫面上的名稱。
3. 看到「已接上 1 條通知連線」後，再切另一個日期、切回今天並切球種。每次等 3–5 秒，最後重新下載。若「網路」分頁顯示官網走其他通知方式，可依連線種類在第 1 步改用 `queryObjects(EventSource)` 或 `queryObjects(XMLHttpRequest)`。

## 旁聽與檔案內容

- 官網用訂閱路徑登記想看的日期和球種，首份清單可從通知連線送回。v4 旁聽內容路徑的請求和回應，也讀取貼上後接到的通知。若早已開啟的連線沒有自動接上，可用上面的手動步驟。
- `calls` 保存請求方法、完整網址和查詢字串、本文的欄位名稱或格式與大小、回應狀態碼和本文。回應從複本讀取，串流進行中下載會包含已收到的片段。檔案不保存請求本文的值、瀏覽器的 Cookie 或任何整組標頭。HTTP 403 或 HTML 驗證頁只留作診斷。
- 「推送」計數涵蓋所有含資料陣列的 `CONTENT_CHANGES` 訊息。`pushes` 只保留已辨識為清單代號的項目（含清單增量）。只有 `refreshed` 完整更新可歸入 `days`。離線匯入直接使用保存好的清單，不重播增量或把它另算成一天。
- 清單按每場的 `idfosporttype` 和 `tsstart` 換算出的台北開賽日拆入 `days`。每組附上 `source`、讀取的 `callId` 或推送的 `pushId`，以及盤口群組名稱（如果有）。推送沒有清單 HTTP 狀態碼，擷取檔會填入匯入用的成功狀態。仍無法分類的資料會留在 `unclassified` 並附原因。
- 每筆回應本文最多 **4 MiB**，回應本文和解析後資料合計最多 **40 MiB**。超過時保留路徑、狀態及能辨識的欄位，面板會提示。呼叫的中繼資料仍會繼續累計。請求本文最多讀 **64 KiB** 來辨識欄位或清單代號；直接交給網頁讀取的一次性請求串流只記格式，以免影響送出。
- v4 本身不發請求。它旁聽目前內嵌頁可見的網路呼叫及公開清單推送。貼上前的本文、其他執行環境內自行發出的請求、官網使用已保存原生函式而繞過旁聽的請求，以及只從頁面快取取出的內容，都可能需要用瀏覽器的「網路」分頁確認。

## 歷史紀錄：第一版第二筆查詢被擋

| 判斷 | 證據 |
| --- | --- |
| **已確認** | 跨網域的絕對網址先遇到 CORS 預檢失敗。帶憑證時回的 `Access-Control-Allow-Origin: *` 與這種讀取方式不相容。省略憑證的那次預檢缺少允許來源的標頭。站主另看到 `sportsbook.js` 讀取 `cdn1-talo-ssb-pr` 的 JSON 時也有 CORS 錯誤。 |
| **已確認** | 同源 `/services/content/get` 第一筆是台北 12/06 的 `ALL`，HTTP 200，有 72 筆賽事資料。第二筆換成台北 12/07 的 `ALL`，HTTP 403，舊片段辨識為 HTML。兩筆約隔 1.5 秒，首頁仍顯示賽事。 |
| **高度可能** | 第二筆在 API 路徑遇到驗證頁或封鎖。歷史的 `stlweb.hdr` 留有另一筆 `403`、`text/html` 和 `cf-mitigated: challenge`。同源請求仍會經過站方安全規則。Cloudflare 的 WAF、Bot 管理和限流都可能對 fetch 或 XHR 回 HTML 驗證頁。 |
| **未知** | 這次 403 的回應沒有保存標頭和 HTML 本文，無法確認是否為 Cloudflare、哪條規則、是否為 Turnstile 或 Managed Challenge。也無法判斷是 1.5 秒間隔、日期及查詢內容、瀏覽器狀態，或是官網有額外的標頭、`clientContext` 欄位、工作階段或 CSRF 設定。 |

舊紀錄核對了 `nfl-odds.mjs`、`next-sports-work/stl.sh` 與 `nfl-spec-formal-2026-12-05.md`。當時 curl 使用公開 `contentId` 和 `clientContext`（`language: 'ZH'`、`ipAddress: '0.0.0.0'`）。筆記記了兩種標頭排列的結果為 5/5 和 0/5。那是早先 curl 實驗的差異，本次瀏覽器的兩筆同源請求沒有做這項對照。若站主還看得到原本那筆 403，單看回應的 `cf-mitigated` 是否為 `challenge` 就能確認是否為 Cloudflare 驗證頁。觸發原因要由運彩網站管理方查安全事件。 [驗證頁判讀](https://developers.cloudflare.com/cloudflare-challenges/challenge-types/challenge-pages/detect-response/) · [驗證頁與 AJAX](https://developers.cloudflare.com/cloudflare-challenges/challenge-types/challenge-pages/) · [安全事件](https://developers.cloudflare.com/waf/analytics/security-events/)

## 箱子離線匯入

先在 `/workspace/ucl-standings-work/cap` 確認目前分支。若還沒拿到新版且工作目錄乾淨，才執行 `git pull --ff-only origin lottery-capture-2026-12-06`。用本機暫存 clone 跑匯入，將下面的絕對路徑換成要匯入的檔案。

```bash
cd /workspace/ucl-standings-work/cap
git branch --show-current
audit_dir=$(mktemp -d /tmp/lottery-import.XXXXXX)
git clone --shared --single-branch --branch lottery-capture-2026-12-06 . "$audit_dir/repo"
cd "$audit_dir/repo"
node preview/phase1/scripts/fetch-lottery-lines.mjs --input /workspace/capture-v4-work/capture-v4-real.json --max-age-minutes 1440
git status --short
```

可匯入 v4（格式 3）、舊瀏覽器檔（格式 2）及舊版依球種保存的檔案（格式 1）。預設收最近 30 分鐘內的檔。匯入歷史檔時按檔齡加 `--max-age-minutes 1440`（一天）或相應的分鐘數。省略 `--commit` 時，結果只寫到目前執行指令的本機副本。

匯入格式 3 時，程式也會檢查 `unclassified` 和成功讀取的 `calls[].body`，從 `data` 賽事陣列或優惠券的 `data.events` 補分類，原始下載檔可直接使用。結果的 `sports` 會按球種顯示總場數，`byDate` 顯示各台北開賽日場數。

同球種、同一運彩賽事 ID 只計一次。清單重複時採用觀測時間較新的一份賽事和盤口。同時觀測時優先有明確球種的清單，優先順序相同時先採用原檔已分類的資料。配對前以觀測時間排除已開賽的場次。若清單有 `_TOKEN_`，會保留有效賽事並提示涵蓋不足。單場詳情也可獨立匯入。

## 12/06 真實瀏覽器檔結果

`capturedAt` 是台北 **2026-12-06 21:40:15.717**，下載約在 21:40:21。Schema 2 的 `days` 有兩筆，12/06 的 `ALL` 成功，含 `payload.data` 和 `payload.version`。12/07 的 `ALL` 只有 403 的狀態，`payload` 為空。這份檔的 `details` 是空物件，成功清單沒有 `_TOKEN_`。72 筆都在台北 12/06 開賽，含 71 場對戰和 1 筆高爾夫冠軍盤。

| 球種 | 筆數 | 盤口／主盤／選項 | 配對成功 | 配對失敗 | 直接存原始快照 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 足球 FBL | 34 | 102／102／272 | 6 | 0 | 28 |
| 冰球 HKY | 21 | 63／63／168 | 0 | 0 | 21 |
| 籃球 BKB | 8 | 24／24／48 | 0 | 0 | 8 |
| 排球 VBL | 6 | 14／14／28 | 0 | 0 | 6 |
| 網球 TNS | 1 | 3／3／6 | 0 | 0 | 1 |
| 手球 HBL | 1 | 1／1／3 | 0 | 0 | 1 |
| 高爾夫 GLF | 1 | 1／0／19 | 0 | 0 | 1 |
| **合計** | **72** | **208／207／544** | **6** | **0** | **66** |

足球的 6 場是英超 2 場，法甲、義甲、德甲和西甲各 1 場。這些場次都找到主客順序正確、開賽時間相差在 15 分鐘內的 ESPN 賽程。另 28 場足球屬於站內配對範圍以外。8 場籃球是歐洲聯賽，這份檔沒有 NBA。其他球種目前直接存原始快照。暫存 clone 實際寫入兩個檔案：

- `football/official-odds-snapshots.json` 寫入 6 筆英超、法甲、義甲、德甲、西甲盤口。運彩編號為 `1198`、`1197`、`1199`、`1192`、`1202`、`1205`。
- `preview/phase1/data/lottery-raw/2026-12-06.json` 寫入 66 筆原始快照。匯入仍會提示 12/07 的清單未取得（HTTP 403）。

### 盤口和聯賽

`ismainline` 是布林值。207 個主盤之外，高爾夫是含 19 個選項的冠軍盤。常見有不讓分、讓分及大小，網球是總局數讓分及大小。兩場籃球的不讓分標為 `istradable: false`。544 個選項的 `currentpriceup` 和 `currentpricedown` 都是字串，十進位賠率用 `1 + currentpriceup / currentpricedown` 換算。足球編號 1369 的不讓分原值是 `27/20`、`9/5`、`5/4`，對應 **2.35／2.80／2.25**。

按球種和官網聯賽名稱計有 48 組。以下名稱已去掉尾端空白，數字是該聯賽筆數，省略時為 1。

- **足球 27 組**：英格蘭超級聯賽（2）、法國甲級聯賽、義大利甲級聯賽、德國甲級聯賽、西班牙甲級聯賽、義大利乙級聯賽（2）、西班牙乙級聯賽、西班牙皇家足協甲級聯賽（3）、德國丙級聯賽、葡萄牙超級聯賽（2）、葡萄牙甲級聯賽、丹麥超級聯賽、丹麥甲級聯賽、俄羅斯超級聯賽、保加利亞甲級聯賽、克羅埃西亞超級聯賽、匈牙利甲級聯賽、印度超級聯賽、希臘超級聯賽（2）、捷克甲級聯賽、斯洛伐克超級聯賽、斯洛維尼亞甲級聯賽、智利甲級聯賽、波蘭超級聯賽、瑞士超級聯賽（2）、羅馬尼亞超級聯賽、賽普勒斯甲級聯賽。
- **冰球 7 組**：Extraliga - Czechia（5）、德國冰球聯賽（4）、大陸冰球聯盟（3）、斯洛伐克超級聯賽（3）、瑞士國家冰球聯賽（3）、奧地利冰球聯賽（2）、丹麥冰球聯賽。
- **籃球 6 組**：德國甲級聯賽（3）、土耳其超級聯賽、希臘甲級聯賽、法國甲級聯賽、立陶宛籃球聯賽、義大利甲級聯賽。
- **排球 5 組**：俄羅斯超級聯賽（2）、巴西超級聯賽、德國甲級聯賽、波蘭超級聯賽、義大利超級聯賽。
- **網球、手球、高爾夫各 1 組**：WTA昂傑、丹麥手球聯賽、英雄世界挑戰賽。

### 樣本縮小方式

[瀏覽器實錄樣本](./fixtures/capture.real-20261206.json) 從 **662,054** 縮到 **175,062 bytes**。保留原本的日期、時間、HTTP 狀態、停止原因，以及全部 72 筆公開賽事、208 個盤口、544 個選項。逐層只保留測試和匯入會用的欄位，包括公開賽事編號、隊名、開賽時間、聯賽、主盤、掛牌旗標、盤線和原始賠率。移除供應商映射、場地、媒體、排序、選項雜湊以及其他無關欄位。樣本沒有 cookie、請求本文或任何標頭。這份樣本與真實原檔離線匯入後，兩個輸出 JSON 逐位元組相同。

## 離線驗證

```bash
node --test preview/phase1/scripts/test-*.mjs football/scripts/test-*.mjs scripts/test-site-publication.mjs
```

測試以合成訊息模擬讀取、訂閱、推送及下載，並用已保存的舊樣本驗證離線匯入。
