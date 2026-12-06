# 足球比分預覽 Worker

本站瀏覽器以一般 GET 向這支 Worker 查足球資料。Worker 只會向固定的 Flashscore 主機取資料，並加上上游要求的 `x-fsign`。前端負責賽事配對、格式驗證與 ESPN 備援。

| Worker GET 路徑 | 用途 |
| --- | --- |
| `/football/list/-1`、`/football/list/0`、`/football/list/1` | 昨日、今日、明日足球列表 |
| `/football/match/<8 碼英數 ID>` | 足球單場比分 |

路徑限定如上。Worker 拒絕查詢參數、重新導向和非白名單來源。上游請求在 2.5 秒中止，網路或上游回應異常會回 502 或 504。瀏覽器用 4 秒的總期限取得列表和比分。Node 測試用本機替身驗證路徑、標頭、來源限制、錯誤與逾時。

```sh
node --test workers/flashscore-proxy/test.mjs
```

## 站主核准後的接線方式

1. 先確認 Flashscore 的資料使用許可。實測和條文出處見[調查紀錄](../../preview/phase1/docs/flashscore-research.md)。
2. 用本目錄的 `wrangler.toml` 和 `index.js` 建立獨立的 `flashscore-football-preview` Worker。設定 `FLASHSCORE_FSIGN` 為上游目前要求的值，實測值見調查紀錄。 `ALLOWED_ORIGINS` 預設只有 `https://raw.githack.com`，可依實際預覽頁的來源加入精確的 Origin，以逗號分隔。
3. 確認 Worker 的兩種路徑都有回應後，在預覽分支的 `preview/phase1/index.html` 將 `phase1-flashscore-proxy` meta 的 `content` 填入該 Worker 的 HTTPS origin，例如 `https://flashscore-football-preview.example.workers.dev`。留空即可回到純 ESPN。

本次工作提供程式碼和離線測試。線上啟用要另行核准及驗證上游能否從 Cloudflare 連線。 `raw.githack.com` 的 Origin 由多個專案共用，來源白名單只能限制瀏覽器跨來源存取，無法證明請求來自這個分支。
