# 足球與美國職籃賽前頁視覺研究

對照 390 與 1280 像素的現行首屏和內頁切片，以及兩份獨立基準評分。參考範圍為既有截圖和《足球／美國職籃研究總結、頁面結構、資料矩陣》及 7M 研究。

| 項目 | 截圖觀察 | 我們要怎麼借用 |
|---|---|---|
| 字級與字重 | StatMuse 讓主要答案先被看到，底下數表再用較細字級。BBC 賽果也用大數字、普通字重的人名與較小的時間，形成清楚層次。來源：`nba/statmuse/question-half-1280.png`、`football/bbc/match-1280-01.png` | 本場線位、賠率和歷史百分比使用三層字重。完整摘要保留正常字重，只加粗主要數字。 |
| 間距節奏 | ESPN 用面板內距聚合相關資料，面板之間有一致的淺灰溝槽。Action 的對戰和盤口卡也用較大的段落間距與較緊的欄內間距。來源：`football/espn/preview-1280.png`、`nba/action/matchup-clear-1280.png` | 卡片間以 16px 為常用節奏，盤別的兩行價格靠近，與下方歷史摘要之間另留空間。 |
| 卡片與區塊 | Breakaway 的快覽和後續對照明度不同。雷速列表將同類賽事放在連續白底；隊伍和欄頭仍可快速定位。來源：`nba/breakaway/compare-tabs-1280.png`、`football/leisu/list-1280.png` | 對戰與本場重點使用兩種表面，明細區共用白底標題和細分隔線。短區塊採相同標題與展開入口。 |
| 表格 | BBC 積分榜的淺色欄頭及細分隔利於橫讀。Sportsnavi、Basketball Reference 與澳客在重資料頁固定欄向，日期、球隊和數字各有位置。虎撲桌機同樣展現欄向的價值，手機保留桌機式表格的狀況則提示了寬度問題。來源：`football/bbc/table-1280.png`、`nba/sportsnavi/standings-1280.png`、`nba/basketball-reference/league-1280-01.png`、`football/okooo/history-1280.png`、`nba/hupu/standings-1280.png`、`nba/hupu/matchup-390.png` | 表頭用淺灰、數字右對齊並採等寬字形，長表由內部容器橫滑。 |
| 色票與對比 | ESPN 用隊色作對戰背景的淡色邊緣，數字留深色。Breakaway 用少量高亮字辨識比較項，暗色底讓顏色可見。來源：`football/espn/stats-1280.png`、`nba/breakaway/panel-stats-1280.png` | 維持淺底和深字，以藍、綠、灰辨識客、主和基準，以靛紫辨識可操作的元素。 |
| 長條圖 | ESPN 的球隊數據用短條和緊鄰的數字配對，指標成組。本站先前示意稿也把數值和樣本放在同一閱讀區域。來源：`football/espn/stats-1280.png`、`7m-study/mockups/side-by-side-nba-1280-annotated.png` | 比例條共用 0–100% 底軌，數值欄固定。場均值用有刻度的共尺點位圖呈現，並標出平均位置。 |
| 徽章 | Action 以淡底襯托每格的盤口價格；7M 的價格比較把時間、階段與數字放在各自欄位。來源：`nba/action/matchup-clear-1280.png`、`7m-study/shots/football-odds-390-01.png` | 運彩盤和國際盤使用同樣的無框淡底標籤，較早、最新、更新時間各成一組，可點擊項有框線和焦點狀態。 |
| 圖示與隊徽 | Yahoo 的足球前瞻與 Titan007 的職籃標頭用隊徽和隊名配對。ESPN 手機的圖片載入缺失仍保留隊名及中心時間的排列。Soccerway 樣本只有未完整載入的圖示與頁首。來源：`football/yahoo/pregame-1280.png`、`nba/titan007/matchup-390.png`、`nba/espn/matchup-390.png`、`football/soccerway/uclmatch-1280.png` | 使用固定的隊徽可視框，並按圖形量感微調尺寸。載入失敗時顯示隊名首字，並保留「客」「主」標記。 |
| 黏性標頭與分頁 | Breakaway 的手機捷徑以單列延續至視窗外，Sportsnavi 與 Titan007 的分頁以明確選取狀態建立位置感。來源：`nba/breakaway/matchup-390.png`、`nba/sportsnavi/league-390.png`、`nba/titan007/matchup-390.png` | 玩法捷徑保留既有順序並固定於視窗頂端。桌機可換行，手機保留單列橫滑。全場統計切換以按壓狀態標示。 |
| 手機第一屏 | ESPN 和 Titan007 將兩隊夾住中心時鐘；7M 示意稿用左右等寬隊伍區讓視線先停在比賽。澳客的桌機欄直接延伸到手機，首屏可見範圍因此變窄。來源：`nba/espn/matchup-390.png`、`nba/titan007/matchup-390.png`、`7m-study/mockups/football-analysis-390.png`、`football/okooo/history-mobile-390.png` | 對戰與隊況縮到一張卡，以左右同向的短資訊展示隊況，說明和全場統計共用一列，將空間留給本場重點及玩法捷徑。 |

## 基準批評對照

| 基準項目 | 本次設計處理 |
|---|---|
| 視覺層級 | 對戰卡置中，摘要與一般明細使用不同的底色及字級。弱化玩法連結底線和盤別底色，讓盤口及賠率先入眼。 |
| 可讀性 | 較早與最新獨立成組，更新時間另起位置。賠率方位各有欄位，分母與資料單位保持在一起。 |
| 一致性 | 兩盤共用標籤規格，各圖共用固定網格；全站頁首、內容和頁尾欄線對齊。 |
| 留白平衡 | 隊伍靠近中間開賽資訊，卡片外距和細項間距分層，高低平均提示貼齊數字。 |
| 色彩 | 區分客隊藍、主隊綠、中性灰與靛紫操作色。上／下方向同時有箭頭與文字，預覽列改用中性色。 |
| 手機第一屏 | 隊況以完整短欄並排，說明和切換靠攏。捷徑單列橫滑，保留底部導覽安全距離。 |
| 精緻度 | 補隊徽、數字排版和獨立摘要表面；減少內框，展開入口使用短標與細線。相同缺線訊息在一列同時標示兩盤。 |
| 一眼看懂 | 分開排本場價格與歷史結果，保留玩法、方位及場數標籤；用有基準點的場均圖與方向標示傳達差異。 |
