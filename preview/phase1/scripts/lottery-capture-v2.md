# 運彩公開賽事旁聽與離線匯入

新版先由站主在官網操作賽事頁，片段旁聽官網自己送出的公開賽事查詢。跑過離線模擬，官網目前使用的實際端點及導覽方式要由站主確認。

## 為什麼第二筆查詢被擋

| 判斷 | 證據 |
| --- | --- |
| **已確認** | 跨網域的絕對網址先遇到 CORS 預檢失敗。帶憑證時回的 `Access-Control-Allow-Origin: *` 與這種讀取方式不相容。省略憑證的那次預檢缺少允許來源的標頭。站主另看到 `sportsbook.js` 讀取 `cdn1-talo-ssb-pr` 的 JSON 時也有 CORS 錯誤。 |
| **已確認** | 同源 `/services/content/get` 第一筆是台北 12/06 的 `ALL`，HTTP 200，有 72 筆賽事資料。第二筆換成台北 12/07 的 `ALL`，HTTP 403，舊片段辨識為 HTML。兩筆約隔 1.5 秒，首頁仍顯示賽事。 |
| **高度可能** | 第二筆在 API 路徑遇到驗證頁或封鎖。歷史的 `stlweb.hdr` 留有另一筆 `403`、`text/html` 和 `cf-mitigated: challenge`。同源請求仍會經過站方安全規則。Cloudflare 的 WAF、Bot 管理和限流都可能對 fetch 或 XHR 回 HTML 驗證頁。 |
| **未知** | 這次 403 的回應沒有保存標頭和 HTML 本文，無法確認是否為 Cloudflare、哪條規則、是否為 Turnstile 或 Managed Challenge。也無法判斷是 1.5 秒間隔、日期及查詢內容、瀏覽器狀態，或是官網有額外的標頭、`clientContext` 欄位、工作階段或 CSRF 設定。 |

舊紀錄核對了 `nfl-odds.mjs`、`next-sports-work/stl.sh` 與 `nfl-spec-formal-2026-12-05.md`。當時 curl 使用公開 `contentId` 和 `clientContext`（`language: 'ZH'`、`ipAddress: '0.0.0.0'`）。筆記記了兩種標頭排列的結果為 5/5 和 0/5。那是早先 curl 實驗的差異，本次瀏覽器的兩筆同源請求沒有做這項對照。若站主還看得到原本那筆 403，單看回應的 `cf-mitigated` 是否為 `challenge` 就能確認是否為 Cloudflare 驗證頁。觸發原因要由運彩網站管理方查安全事件。 [驗證頁判讀](https://developers.cloudflare.com/cloudflare-challenges/challenge-types/challenge-pages/detect-response/) · [驗證頁與 AJAX](https://developers.cloudflare.com/cloudflare-challenges/challenge-types/challenge-pages/) · [安全事件](https://developers.cloudflare.com/waf/analytics/security-events/)

## 站主操作清單

1. 用平常的瀏覽器開啟 [官網每日賽事](https://www.sportslottery.com.tw/sportsbook/daily-coupons)，維持登出。等到球種選單和賽事出現，約 5–10 秒。開 DevTools 的「主控台」，選網頁本身的執行環境，貼上主控台版。右下方會出現「運彩旁聽」面板，初始是 0 場。
2. 在同一頁的「體育」下拉和日期列操作。截圖確認這裡有 `today`、後續日期和向右箭頭。先點另一個日期，再點回 `today`，讓官網有機會重新讀今天的清單。每次切換後等 3–5 秒，看到面板的「已攔到：球種／日期／場數」再往下。等約 10 秒仍沒動靜，就檢查下方的「面板一直是 0」。
3. 每個台北日期都從同一個 [每日賽事網址](https://www.sportslottery.com.tw/sportsbook/daily-coupons) 上的日期列切換。先今天，再依序選明天至第四天後。截圖看得到 12/06 到 12/10 的按鈕。若日期列需要橫移，使用右箭頭。日期可能只存在頁面狀態裡，需由站主看實機網址是否有變。
4. 每一天依下表操作，先選球種，再確認日期仍是目標日。若有「全部球種」選項就先選它。截圖中「全部」按鈕和「電視」「直播串流」並排，因此要用「體育」下拉找球種。每切一次等 3–5 秒，核對訊息的日期和球種。若官網讀到了空清單，面板會顯示 0 場。沒出現新訊息或遇到驗證頁，就保留已攔到的資料。

| 次序 | 球種 | 網址與入口 |
| --- | --- | --- |
| 1 | 足球 FBL | 每日賽事 → Soccer。站主截圖已確認。 |
| 2 | 籃球 BKB | 每日賽事 → Basketball／籃球。下拉是否有這個選項待確認。需看 NBA 聯賽頁時，可參考站主提供的 [NBA 路由例](https://www.sportslottery.com.tw/sportsbook/sport/籃球/34765.1)。 |
| 3 | 冰球 HKY | 每日賽事 → Ice Hockey／冰球。左欄已見，日期下拉入口待確認。 |
| 4 | 網球 TNS | 每日賽事 → Tennis／網球。左欄已見，日期下拉入口待確認。 |
| 5 | 美式足球 UFB | 每日賽事 → American football／美式足球。左欄已見，日期下拉入口待確認。 |
| 6 | 橄欖球 RBU | 每日賽事 → Rugby Union／橄欖球。左欄已見，日期下拉入口待確認。 |
| 7 | 手球 HBL | 每日賽事 → Handball／手球。左欄已見，日期下拉入口待確認。 |
| 8 | 排球 VBL | 每日賽事 → Volleyball／排球。左欄已見，日期下拉入口待確認。 |
| 9 | 高爾夫 GLF | 每日賽事 → Golf／高爾夫。左欄已見，日期下拉入口待確認。 |
| 10 | 羽球 BAD、棒球及其他臨時球種 | 每日賽事 → 對應球種。是否出現視當天公開賽程而定，棒球代碼也待實機確認。 |

5. 若下拉沒有某球種，改用左欄的官網入口。一般球種或聯賽的路由**推測**是 `/sportsbook/sport/<球種>/<路由ID>`，請點官網連結確認實際網址。API 裡美國職籃的 `idfotournament` 樣本是 `25793`，與站主的網址例 `34765.1` 不同，其他球種的路由 ID 保留給實機查證。
6. 若需要補某場的盤口，點賽事名稱或該場的詳情入口，等 3–5 秒看到「已攔到：單場 …／詳情」。單場路由可參考站主提供的 [單場網址例](https://www.sportslottery.com.tw/sportsbook/event/3512613.1)。舊賽事可能已下架，優先點當天畫面上的場次。只有回傳的 `contentId.type` 為 `event`，且本文是對應的賽事 JSON 時，詳情才會收進檔案。
7. 在同一頁內切換，面板還在就繼續用。若要在網址列開新網址、整頁重載或換分頁，先按面板「下載 capture.json」。新頁載入後重貼主控台版，或使用下面的單行書籤。每個分頁各自累計，已下載的各批檔案可逐一離線匯入。完成後按「下載 capture.json」。檔案涵蓋面板實際攔到的清單和詳情。

### 面板一直是 0

先開 DevTools 的「Network」，篩選 `/services/content/get`，看正常切換日期時是否出現一筆公開 JSON。若有，記下 `contentId.type`、公開的 `contentId.id` 和狀態碼。需要帶回資料時，可以從這筆成功請求的「Response」複製公開 JSON 本文。請勿帶回整份 HAR、標頭或完整請求內容。

官網如果一開始就保存了原本的 `fetch`、自行在其他執行環境取資料，或直接使用 CDN 的 JSON 或頁面快取，面板可能收不到。現有紀錄沒有可讀的 `sportsbook.js` 原始碼。從 CDN 錯誤只能推測官網可能有 API 之外的讀取路徑，尚無證據能指出特定記憶體 store 或 `window.__*`。效能紀錄可看資源路徑和傳輸大小等中繼資料，無法取回本文。 [Resource Timing](https://developer.mozilla.org/en-US/docs/Web/API/Performance_API/Resource_timing)

若正常切換後仍沒有收進面板，請貼一次探索版，把主控台的「運彩唯讀探索」結果帶回。它列出疑似公開賽事相關的全域物件名稱與類型、localStorage 鍵名、IndexedDB 資料庫名稱和版號，以及名稱的位元組數與瀏覽器有提供的容量估計。逐項資料大小須讀內容才知道，所以這版只取容量中繼資料，略過看起來像帳號或憑證的名稱。資源紀錄只顯示主機、類型和筆數。

### 可貼上的片段

- 主控台版 [lottery-capture-snippet.js](./lottery-capture-snippet.js)。支援 `eventListBySportTypeDay`、同格式的 `eventListByDay` 和單場 `event`。每個相同的 `contentId` 保留最新成功回應，各頁碼不同時各自保存。清單和詳情放原本的 JSON 資料，外層只附公開查詢代號、觀測時間和清單狀態。
- 單行書籤版在操作單 `/workspace/ucl-standings-work/cap2-out/SNIPPET-v2.md`。新增瀏覽器書籤，把整行 `javascript:` 開頭的文字貼到書籤「網址」欄。下次開到官網賽事頁，再點這個書籤。瀏覽器若沒有出現面板，改用主控台版。
- 探索版 [lottery-capture-explore.js](./lottery-capture-explore.js)。
- 手動備援 [lottery-capture-single.js](./lottery-capture-single.js) **易被擋，預設不用**。只有手動執行時才送出一筆同源 `ALL`，查台北今天，結果會下載成檔案。遇到 403 或驗證頁就結束這次操作。

## 箱子離線匯入

先在 `/workspace/ucl-standings-work/cap` 確認目前分支。若還沒拿到新版且工作目錄乾淨，才執行 `git pull --ff-only origin lottery-capture-2026-12-06`。用本機暫存 clone 跑匯入，將下面的絕對路徑換成要匯入的檔案。

```bash
cd /workspace/ucl-standings-work/cap
git branch --show-current
audit_dir=$(mktemp -d /tmp/lottery-import.XXXXXX)
git clone --shared --single-branch --branch lottery-capture-2026-12-06 . "$audit_dir/repo"
cd "$audit_dir/repo"
node preview/phase1/scripts/fetch-lottery-lines.mjs --input /workspace/ucl-standings-work/cap2-out/capture-real-2026-12-06.json
git status --short
```

預設收最近 30 分鐘內的檔。匯入歷史檔時按檔齡加 `--max-age-minutes 1440`（一天）或相應的分鐘數。批次時間保留擷取時刻。旁聽版每筆另有觀測時間，配對前會用該筆時間排除已開賽的場次。這次匯入省略 `--commit`。若清單有 `_TOKEN_`，會保留其他有效賽事並提示涵蓋不足。單場詳情也可獨立匯入。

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

360 項通過，0 失敗，0 跳過。測試涵蓋 fetch、XHR、下載、重載提示和真實樣本匯入。驗證期間只有使用已保存的運彩資料。
