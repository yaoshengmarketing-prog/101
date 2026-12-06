# 足球即時比分來源調查

查詢日期為 2026-12-06（台北時間）。足球預覽採用「獨立 Worker 轉接 Flashscore 即時總分，ESPN 備援」的接法。預覽頁的 Worker 網址預設留空，現階段打開分支預覽會直接用 ESPN。

## 瀏覽器能否直抓

對下列 Flashscore URL 實際送出 GET 與 OPTIONS。GET 送 `Origin: https://yaoshengmarketing-prog.github.io` 及 `x-fsign: SW9D1eZo`。OPTIONS 送相同 Origin、`Access-Control-Request-Method: GET` 和 `Access-Control-Request-Headers: x-fsign`。

| 端點 | 帶標頭 GET | 不帶 `x-fsign` GET | OPTIONS |
| --- | --- | --- | --- |
| `/2/x/feed/f_1_0_3_en_1` | 200，`Access-Control-Allow-Origin: *` | 401 | 200，允許 `GET, OPTIONS` 與 `x-fsign`，缺 `Access-Control-Allow-Origin` |
| `/2/x/feed/dc_1_YwsJMXZR` | 200，`Access-Control-Allow-Origin: *` | 401 | 同上 |

換成 `https://raw.githack.com` 或本機 Origin，OPTIONS 同樣缺少允許的來源。單場 OPTIONS 帶 `https://www.flashscore.com` 則回傳該 Origin。以無網路攔截的 Chromium 實測，從 `raw.githack.com` 頁面呼叫兩個端點時，瀏覽器在預檢就攔下並回報缺少允許來源。從本機頁面測單場也一樣。測試網址為 [今日足球列表](https://local-global.flashscore.ninja/2/x/feed/f_1_0_3_en_1) 與 [切爾西對利物浦單場](https://local-global.flashscore.ninja/2/x/feed/dc_1_YwsJMXZR)。

```sh
origin='https://yaoshengmarketing-prog.github.io'
feed='https://local-global.flashscore.ninja/2/x/feed'
for path in f_1_0_3_en_1 dc_1_YwsJMXZR; do
  curl -sS -D - -o /dev/null -H "Origin: $origin" -H 'x-fsign: SW9D1eZo' "$feed/$path"
  curl -sS -D - -o /dev/null -X OPTIONS -H "Origin: $origin" \
    -H 'Access-Control-Request-Method: GET' -H 'Access-Control-Request-Headers: x-fsign' "$feed/$path"
done
```

## 格式、時間與備援

- 列表的 `f_1_{-1|0|1}_3_en_1` 分別取得昨日、今日、明日賽事。三種日期均實測回 200，回應是 UTF-8 純文字。使用 `~` 分列、`¬` 分欄、`÷` 分隔鍵和值。聯賽看 `ZA` 名稱與 `ZL` 路徑，賽事看 `AA` ID、`AD` Unix 開賽秒數、`AE/AF` 主客隊名。部分場次有 `FH/FK` 常用名稱與 `WU/WV` 英文網址名。
- 單場用 `dc_1_<id>`。`DC` 是開賽秒數，`DE/DF` 是主／客總分，`DB` 是節次或狀態。錄製中看到 `12` 上半、`38` 中場、`13` 下半、`3` 完賽。`DI` 在錄製的上、下半樣本均為 `0`，中場或完賽為 `-1`，因此不用它畫分鐘。未確認的狀態或格式會由 ESPN 接手。
- 前端使用現有隊名資料產出的英文鍵和中文名稱，另補已核對的 Flashscore 英文異名。配對要求同聯賽、同主客隊、開賽時間相差至多 10 分鐘。重複的同一 Flashscore ID 合併；兩個不同 ID 對上同一場、兩場 ESPN 對上同一 ID 都視為歧義。跨日同時檢查 UTC 與台北日期，列表快取 10 分鐘，比分每輪更新。
- 已設定 Worker 時，ESPN 和 Flashscore 同一輪並行請求。有效的 Flashscore 總分可先顯示，時鐘、節次、各半場比分、進球細節和完賽由 ESPN 提供。ESPN 暫缺時沿用最後取得的時鐘，尚未收到時鐘就沿用原本的簡版。總分先到時，各半場數字可能晚一輪或多輪才跟上。ESPN 追到同一比分時不重播進球動畫。
- Flashscore 逾時、無法配對、格式異常或回報較低時，各場選用有效的 ESPN 資料。若 ESPN 還落後於已顯示的總分，先保留該分數，兩輪連續確認兩邊都回報同一較低比分，就用 ESPN 修正。Flashscore 最近一次有效總分過 60 秒後，改採 ESPN，即使需要修正較低分。ESPN 確認完賽時立即採用其比分。
- 12/06 11:26:26 至 11:26:56，抽查一場進行中的澳洲 A-League，每 5 秒一筆。單場回應 7/7 為 200，往返 398–1,545 毫秒，`Age` 0–23 秒，期間一直是 2:1。今日、昨日和明日列表首次探測的 `Age` 分別是 96、99、88 秒。可確定邊緣快取會重複供應同一回應。這段剛好沒有比分變動，進球延遲用下方競速錄製衡量。 [現場抽測端點](https://local-global.flashscore.ninja/2/x/feed/dc_1_4GCwvV3c)

## 12/05 錄製重播

用 `scripts/replay-flashscore.mjs` 讀取已錄好的資料。排除停錄前後的 4 筆，以及萊比錫對美因茨曾取消的 1:1，保留能確認同一球的 6 筆。原始以兩邊第一次收到同一比分的時間差計。5 秒重播在固定整點讀最近一個輪詢間隔內的樣本，交給正式比分解析、選擇與進球判斷流程。

| 賽事（主隊在前） | 比分 | 原始提早 | 5 秒重播提早 |
| --- | ---: | ---: | ---: |
| 切爾西－利物浦 | 1:0 | 38.181 秒 | 40 秒 |
| 切爾西－利物浦 | 3:0 | 41.513 秒 | 40 秒 |
| 桑坦德－拉科魯尼亞 | 1:0 | 51.623 秒 | 50 秒 |
| 蒙扎－科莫 | 1:0 | 61.688 秒 | 65 秒 |
| 勒沃庫森－門興 | 0:1 | 48.312 秒 | 45 秒 |
| 萊比錫－美因茨 | 0:1 | 51.360 秒 | 50 秒 |
| 平均 | 6/6 球先到 | 48.780 秒 | 48.333 秒 |

錄製只保留已解析的比分欄位，因此重播按錄製欄位重組單場格式。列表、配對、HTTP 與畫面由另外的測試驗證。這組數字未含 Cloudflare 轉接後的網路時間。Flashscore 沒公布這些端點的更新承諾。

## 使用條款與 robots.txt

2026-12-06 查看 Flashscore 條款網頁及當時連結的英文 PDF v4，PDF 末頁標示 2023-04-01。第 1.2 條表示網站使用條文也適用未註冊訪客。

- 第 2.2 條原文「You may not use the Site for any commercial purpose.」同段把使用限於個人用途。 [Flashscore 使用條款](https://www.flashscore.com/terms-of-use/)
- 第 2.9 條以「making available to the public」說明對外提供資料。抽取或向公眾提供全部或質量上實質一部分的資料庫內容，條文明列須取得明確同意，並提到適用法律允許的範圍。 [官方英文 PDF，第 2–3 頁](https://docs.livesport.services/terms/terms-of-use/tou_2_web_en_v4.pdf)
- 第 2.10 條原文包含「embedding, aggregating, scraping or recreating it without our express consent」。同條也禁止用自動請求對網站伺服器造成負擔，並保留一般有拘束力的法律規定例外。 [Flashscore 使用條款](https://www.flashscore.com/terms-of-use/)
- 官網 robots.txt 原文有 `User-agent: *` 與 `Disallow: /live/`。另查 `local-global.flashscore.ninja/robots.txt` 回 404。robots.txt 規則按主機適用，前述官網規則指向官網的 `/live/` 路徑。 [官網 robots.txt](https://www.flashscore.com/robots.txt) [資料主機 robots.txt](https://local-global.flashscore.ninja/robots.txt)

條文明確限制未經同意擷取、彙整和商業使用。本案的自動輪詢與在另一網站提供比分涉及這些限制，部署轉接也會面對上游改格式、拒絕請求或停供的風險。公開啟用前應由站主決定是否先取得書面授權，並確認轉接地區的連線品質。
