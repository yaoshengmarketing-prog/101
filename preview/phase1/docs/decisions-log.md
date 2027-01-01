# 運彩 101 預覽站定案規格紀錄（Decisions Log）

本文件整理所有經站主確認定案的規格與紅線，來源包含 `/workspace/101-reports-archive/` 各期定案檔（`2026-12-24-four-sports-audit.md`、`2026-12-24-four-sports-seo-titles.md`、`2026-12-24-dual-ai-keyword-pages/synthesis.md`、`2026-12-27-redesign-and-livescore/synthesis.md`）以及 `preview/phase1/README.md`、`STYLE.md`、`WORDING.md`。

**每次修改前必讀，修改後必須通過 `node preview/phase1/scripts/check-required-sections.mjs` 才可上預覽站。**

---

## 1. 網站定位與資料真實性（核心紅線）
- **定位**：台灣玩家賽前看真實數據、自己研究比賽的數據站；只整理數字，不寫預測、分析稿或保證贏錢。
- **真實性**：比分、戰績、傷兵、球員數據、盤口只能抓公開真實來源，絕不捏造；抓不到就留空或標「未提供／待公布」，絕不寫成 0 或沒有進球。每個數字須經第二來源核對。
- **盤口原則**：盤口不是主角，不佔第一屏版面。所有過盤／大小統計**只用國際盤**，過盤紀錄一律寫「**過／倒**」（如「7 過 3 倒」），不寫「過／未」；運彩盤只精簡顯示，絕不參與任何統計計算。

## 2. 關鍵字導向架構與頁面拆分
- **獨立頁架構**：每個主流搜尋關鍵字獨立開頁，底層共用同一份每日自動更新資料。
- **即時比分 vs 運彩分析拆分**：`live-scores.html`（及各球種／聯賽即時比分頁）與 `analysis-v2.html`（及各聯賽分析頁）各自獨立，標題各對準主關鍵字不互搶。
- **導覽入口**：首頁（`index-v2.html`）與即時比分總頁必須直達各球種與主力聯賽即時比分頁；每場比賽卡直連兩隊單場數據頁。
- **對應手機截圖**：
  - 首頁：`decisions-shots/index-v2-mobile.png`
  - 即時比分總頁：`decisions-shots/live-scores-mobile.png`
  - 運彩分析總覽：`decisions-shots/analysis-v2-mobile.png`

## 3. 網頁標題與描述公式（SEO 定案）
- 來源：`2026-12-24-four-sports-seo-titles.md`、`preview/phase1/scripts/test-seo-titles.mjs`
- **日期格式**：單場頁標題日期用數字 `M/D`（如 `1/2`），不用中文日期，不放年份；完整 `YYYY-MM-DD` 放進頁面簡介（description）。
- **單場頁不硬塞「即時比分」**：單場頁頂部即時顯示真實比數（開打前顯示時間、進行中顯示比數、完賽定格最終比數），但 `<title>` 與 `<h1>` 不塞「即時比分」以免搶即時比分頁排名。
- **運彩編號**：僅在該場台灣運彩真的有開盤且抓到真實編號時才附在標題／簡介，沒開就不放。
- **完賽頁保留收錄**：一般例行賽完賽後改為賽後版（標題含比分與勝隊），保留讓搜尋引擎收錄，不提前 `noindex`。

## 4. 聯賽名稱與隊名規則
- **籃球／冰球／網球中英並列**：`NBA 美國職籃`、`NCAA 美國大學籃球`、`CBA 中國職籃`、`NHL 北美冰球`、`ATP 男子職網`、`WTA 女子職網`（網頁標題、分類與畫面標頭一致）。
- **足球五大聯賽與歐冠純中文**：`英超`、`西甲`、`義甲`、`德甲`、`法甲`、`歐冠`（PR #274 定案，不加英文縮寫前綴）。
- **台灣譯名**：隊名照台灣運彩投注單或台灣主流媒體譯名，不用馬會譯名；球員缺中文譯名時保留英文原名，不可把整筆球員資料丟棄。

## 5. 比分寫法與對照表方向
- **一眼看懂誰贏誰**：禁止孤零零只寫「2 比 3」。逐場比分隊名緊貼比數，並標明勝隊。
- **橫排比分置中**：例如「`諾丁漢森林 0 : 2 曼聯`」，禁止客隊靠最左、主隊貼最右而中間留大空白（PR #285 定案）。
- **對照表標頭**：左右並排對照兩隊數據時，桌機與手機上方都要寫出隊名與「（客）／（主）」，不靠顏色區分。

## 6. 主客場口徑與統計範圍標示
- **主客場優先**：客隊優先直接呈現客場數據、主隊優先直接呈現主場數據。
- **統計範圍講清楚**：每個數字必須在區塊標題或名稱標明統計口徑（全季、主場、客場、近十場、近五十二週硬地等）；區塊標題已寫「全季」時，細項不可重複一直寫「全季」。

## 7. 白話用語與禁用術語
- 欄位一律用簡短直覺的日常白話（如「平均得分」「平均失分」「進攻節奏快慢」）。
- **嚴禁出現以下術語**（由 `check-required-sections.mjs` 自動把關）：
  - `攻防效率`、`進攻效率`、`防守效率`、`效率淨值`、`每百次進攻平均得分`

## 8. 視覺版面、緊湊小格與「看更多明細」
- **主視覺定案**：方案 A「淺色簡約精緻版」為預設主版，頂部提供「方案 C 深色夜間版」切換鈕（`data-theme`）。
- **禁止文章式長句數據**：多項數據禁止橫著串成一整句文字段，一律改為緊湊數據小格（`stat-chips`）或緊湊表格（PR #284 定案），避免浪費空白與一直往下滑。
- **次要明細收合**：主要數據放前段第一眼，進階細項收在底部「`看更多明細 ▼`／`收合 ▲`」按鈕中。
- **對應手機截圖**：
  - 籃球單場頁：`decisions-shots/basketball-v2-mobile.png`
  - 足球單場頁：`decisions-shots/football-v2-mobile.png`
  - 冰球單場頁：`decisions-shots/hockey-v2-mobile.png`
  - 網球單場頁：`decisions-shots/tennis-v2-mobile.png`
  - 聯賽頁（英超）：`decisions-shots/epl-v2-mobile.png`
  - 積分榜（NBA）：`decisions-shots/nba-standings-v2-mobile.png`
  - 經典賽程頁（含 NFL）：`decisions-shots/schedule-mobile.png`

## 9. 即時比分更新頻率與桌機 3 欄比分牆
- **5 秒直抓**：訪客瀏覽器每 **5 秒（`5000ms`）** 直抓最新比分（`v2-live-engine.js` 與 `live.js` 皆由 `check-required-sections.mjs` 鎖定驗證，不可改慢成 15 秒）。
- **版面壓縮**：桌機版採 3 欄緊湊比分牆，減少空白、以比分為主角；足球即時比分總頁集中英超、西甲、義甲、德甲、法甲、歐冠。

## 10. 發布與自動化防線
- **預覽站與正式站隔離**：所有變更合併至 `main` 即更新預覽站（`https://yaoshengmarketing-prog.github.io/101/preview/phase1/`）；絕不啟用 `production-pages`（452430426），不碰正式站 `pawpawsports.com`，不動 Cloudflare Worker `live-data-trigger`。
- **雙重自動檢查**：PR 階段由 `.github/workflows/preview-phase1-pr-check.yml` 執行，每日資料建置由 `.github/workflows/preview-phase1-data.yml` 在發布前執行 `node preview/phase1/scripts/check-required-sections.mjs`；檢查未通過即阻止發布。
