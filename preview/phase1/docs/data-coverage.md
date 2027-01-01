# 運彩 101 雙 AI 數據覆蓋總表與缺項真實資料來源

本總表彙整 `/workspace/101-reports-archive/` 內所有雙 AI（GPT＋Gemini）研究與採用清單（`2026-12-19-t68-data-first`、`2026-12-23-basketball-data-list`、`2026-12-23-football-data-list`、`2026-12-24-hockey-data-list`、`2026-12-23-tennis-data-list`）以及 `yaoshengmarketing-prog/yuncai101-workspace` 的研究紀錄，逐球種核對目前預覽站（`preview/phase1/`）實際顯示狀況、擺放位置是否合理、未顯示原因，以及可用且允許抓取的真實資料來源。

> **嚴格禁用來源（本表所有缺項方案均完全排除）**：TeamRankings、Covers、Flashscore、MoneyPuck、Daily Faceoff、FotMob、SofaScore、NBA.com 即時 JSON。
> **盤口原則**：盤口是站主最不在意的部分（訪客本來就看得到盤口），本表以「幫助玩家研究比賽的真實數據」為核心，盤口僅作精簡附註。所有統計統一只用國際盤，運彩盤只顯示不參與計算。每個補上站的數字須經第二來源核對。

---

## 一、籃球（NBA 美國職籃／NCAA 美國大學籃球／CBA 中國職籃）
資料來源檔案：`2026-12-23-basketball-data-list/comparison-and-adoption.md`、`basketball-v2-preview.html`、`assets/basketball-v2.js`

| 項目 | 雙 AI 判定 | 目前網站有無顯示 | 頁面與區塊 | 位置是否合理 | 未顯示原因／缺項真實來源與取得方式 |
|---|---|---|---|---|---|
| 兩隊近三年交手（日期、主客、比分、四節 vs 含延長、各節比分） | 採用 | 有 | `basketball-v2-preview.html` `#h2h` | 合理（最前段第一眼） | 已上站；舊賽制（如 CBA 48→40 分鐘）已分開標註與平均。 |
| 全季／主場／客場場均得分與失分、淨勝分 | 採用 | 有 | `basketball-v2-preview.html` `#form` | 合理（前段） | 已上站；客隊優先客場、主隊優先主場。 |
| 近 5 場／近 10 場場均得失分與近 5 場逐場實際比分 | 採用 | 有 | `basketball-v2-preview.html` `#form` | 合理（前段） | 已上站。 |
| 傷兵名單與更新時間（NBA 官方傷兵 PDF＋ESPN） | 採用 | NBA 有；NCAA／CBA 無 | `basketball-v2-preview.html` `#form` | 合理（前段） | **NCAA／CBA 缺項**：官方無統一 JSON；可查 NCAA 聯盟官方傷病公告（SEC/Big Ten Availability Report PDF）或 ESPN 球隊 news API（`site.api.espn.com/apis/site/v2/sports/basketball/mens-college-basketball/teams/{id}`）搭配媒體第二來源核對。 |
| 聯盟排名小標籤（如「東區第 3」） | 採用 | NBA 有；NCAA 無 | `basketball-v2-preview.html` 頂部記分板 | 合理 | NCAA 可從 ESPN `mens-college-basketball/rankings`（AP Top 25）補上排名標籤，並以 NCAA.com 官方排名頁核對。 |
| 贏球平均贏幾分、輸球平均輸幾分 | 採用 | 有 | `basketball-v2-preview.html` `#core` | 合理 | 已上站。 |
| 進攻節奏快慢（每 48 分鐘回合數）與聯盟平均基準 | 採用 | **已補回（NBA）**；NCAA／CBA 缺聯盟平均 | `basketball-v2-preview.html` `#core` | 合理 | 本次已補回 NBA 真實全聯盟平均節奏（由當季全部完賽盒資料計算，`leagueAverage.pace`）；NCAA／CBA 亦可比照由批次內完賽盒資料計算。 |
| 共同對手戰績對照 | 採用 | 有 | `basketball-v2-preview.html` `#core` | 合理 | 已上站。 |
| 5 分內勝負、10/15 分以上勝負、延長賽次數與灌水分數、近 5 vs 前 5 淨分 | 採用（放明細） | 有 | `basketball-v2-preview.html` `#details`（看更多明細） | 合理（次要收合） | 已上站。 |
| 各節得失分與投籃細項（命中率、三分、罰球、籃板、失誤） | 採用（放明細） | 有 | `basketball-v2-preview.html` `#details` | 合理 | 已上站。 |
| 主力球員數據（場均得分、籃板、助攻、上場時間） | 採用（放明細） | NBA／CBA 有；NCAA 保留英文原名 | `basketball-v2-preview.html` `#details` | 合理 | NCAA 在 `build-basketball-v2-batch.py` 設定 `player_namer=lambda p: None`；若允許保留英文原名（比照 PR #286），ESPN boxscore 已有完整真實球員數據，無需新來源，並以 NCAA.com stats 核對。 |
| 賽程休息天數、背靠背、客場連戰與上一場城市 | 採用（放明細） | 有 | `basketball-v2-preview.html` `#details` | 合理 | 已上站。 |
| 本場裁判組名單 | 採用（放明細） | **已補回**（開賽前公布時顯示） | `basketball-v2-preview.html` `#details` | 合理 | 先前程式檢查完 ESPN `officials` 卻將 `crew` 寫死為 `[]`，本次已補回真實名單；第二來源可核對 NBA Official Assignments 頁面（`official.nba.com/referee-assignments/`）。 |
| 裁判個人吹哨傾向（場均犯規、主隊勝率、大小分傾向） | 雙 AI 建議 | 無（還沒做） | 尚未上站 | 若補上放 `#details` | **允許來源**：Basketball-Reference 裁判頁面（`basketball-reference.com/referees/`）或由本季已收錄 ESPN 完賽 summary 的 `gameInfo.officials` 自行彙總每場犯規與總分，並與 NBA Official 統計核對。 |
| 歷年累計交手勝率、單隊分差中位數、單隊合計分區間 | 不採用 | 無 | — | — | **站主明確不要**（跨季無參考價值／單隊對手不同不可比較）。 |

---

## 二、足球（英超／西甲／義甲／德甲／法甲／歐冠／澳職）
資料來源檔案：`2026-12-23-football-data-list/comparison-and-adoption.md`、`football-v2-preview.html`、`assets/football-v2.js`

| 項目 | 雙 AI 判定 | 目前網站有無顯示 | 頁面與區塊 | 位置是否合理 | 未顯示原因／缺項真實來源與取得方式 |
|---|---|---|---|---|---|
| 傷停與先發變動摘要＋傷停明細 | 採用 | **已補回（英超 7/7 場）**；西義德法澳暫缺 | `football-v2-preview.html` `#coach`、`#lineup` | 合理（第一眼摘要＋中段明細） | 先前在 PR #255 被寫死為空陣列；本次已接回 **英超官方 Fantasy Premier League API**（`fantasy.premierleague.com/api/bootstrap-static/`，含傷缺／出賽未定／停賽與傷情備註），並以 ESPN 賽前新聞核對。西／義／德／法缺項可評估 API-Football 公開頁或各聯賽官方傷停公告＋Transfermarkt 傷停頁（確認 robots 規範後）作第二來源核對。 |
| 賽前主帥、上任、前任與帶隊勝和敗 | 採用 | 有 | `football-v2-preview.html` `#coach` | 賽前摘要 | Wikidata P286、P580、P582，搭配球會或聯賽公告。男子一隊以已核對的條目和 ESPN 球隊 ID 配對。以本季該項賽事開賽前已完成的比分計算，主客場優先。 |
| 球場、城市與客隊移動 | 採用 | 有 | 頁首、`#schedule` | 場地與休息摘要 | ESPN 場館原始資料、站內 `europe-venues.json` 譯名、Open-Meteo／GeoNames 同國城市座標。公里數取上一場比賽地到本場比賽地的直線估算。 |
| 目前積分榜區域、歐戰資格與升降級分差 | 採用 | 有 | `#form` | 積分榜摘要 | 歐冠、歐霸、歐會依 ESPN 積分榜標記。歐冠頁另外用同一 ESPN 球隊 ID 對照國內聯賽排名。沒有可靠標記或對照時留空。 |
| 主客場近況（全季／客隊客場／主隊主場／近 5／近 10 切換） | 採用 | 有 | `football-v2-preview.html` `#form` | 合理（前段） | 已上站。 |
| 兩隊近三年交手（比分、上半場比分、紅牌） | 採用 | 有 | `football-v2-preview.html` `#h2h` | 合理（前段） | 已上站。 |
| 全季上下半場得失球與先進球統計 | 採用 | 有 | `football-v2-preview.html` `#half` | 合理 | 已上站。 |
| 最近 6 場比賽、休息天數（14 天內場次）與接下來 3 場賽程 | 採用 | **已補回（16/16 場）** | `football-v2-preview.html` `#schedule` | 合理 | 先前 ESPN 賽程漏帶 `&fixture=true` 導致未來賽程 0/16；本次已補回，16/16 場皆顯示真實接下來賽程。 |
| 先發名單（開賽前顯示上一場名單） | 採用 | 有 | `football-v2-preview.html` `#lineup` | 合理 | 已上站。 |
| 全季射門與射正、控球率 | 採用 | 有 | `football-v2-preview.html` `#shots` | 合理 | 已上站。 |
| 全季預期進球（xG／xGA） | 採用 | 經典頁有；v2 單場頁未併入 | 經典 `index.html?game=` 有；`football-v2` 未顯示 | 應併入 `football-v2` `#shots` 區塊 | 站內 `preview/phase1/data/football-xg/`（來源 Understat）已有真實 xG 資料，只需在 `build-football-v2-batch.py` 讀取並寫入 `shots` 區塊（第二來源可核對 FBref）。 |
| 全季進球時段（0-15…76-90+） | 採用 | 有 | `football-v2-preview.html` `#minutes` | 合理 | 已上站。 |
| 全季角球統計（場均、上下半場） | 採用 | 有 | `football-v2-preview.html` `#corners` | 合理 | 已上站。 |
| 全季黃紅牌與十二碼 | 採用 | 有 | `football-v2-preview.html` `#cards` | 合理 | 已上站。 |
| 主裁判姓名與本季執法場均黃紅牌 | 採用 | **已補回**（公布主裁時自動算） | `football-v2-preview.html` `#referee` | 合理 | 先前寫死 `"未提供"`，本次已接上 `data/football-cards/2026.json`（1,804 場實績），主裁一公布即顯示本季國內聯賽／國際賽執法場次與場均黃紅牌。 |
| 全季主力球員數據與「其餘上場球員」展開 | 採用 | **已修復缺譯名掉人** | `football-v2-preview.html` `#players` | 合理 | 先前未建中文譯名球員直接被丟棄導致諾丁漢森林、伊普斯維奇、澳職等 7 場缺人；本次已改為缺譯名保留英文原名。 |
| 全季比分分布與半全場、本場盤口與近十場過盤 | 採用 | 有 | `football-v2-preview.html` `#dist`、`#odds` | 合理（最底段） | 已上站。 |
| 場地天氣（氣溫、降雨機率、風速） | 雙 AI 建議 | 無（還沒做） | 尚未上站 | 可放 `#schedule` 或頂部場地資訊 | **允許來源**：Open-Meteo 免費開放氣象 API（`api.open-meteo.com/v1/forecast`，免金鑰、CC-BY），以球場經緯度查詢開賽當小時氣溫／降雨／風速，並以中央氣象署或 Meteo-France/Met Office 公開預報核對。 |

---

## 三、冰球（NHL 北美冰球）
資料來源檔案：`2026-12-24-hockey-data-list/comparison-and-adoption.md`、`hockey-v2-preview.html`、`assets/hockey-v2.js`

| 項目 | 雙 AI 判定 | 目前網站有無顯示 | 頁面與區塊 | 位置是否合理 | 未顯示原因／缺項真實來源與取得方式 |
|---|---|---|---|---|---|
| 本場先發門將與全季守門員數據（撲救率、場均失球、高危險／主客場細分） | 採用 | 有 | `hockey-v2-preview.html` `#starters`、`#goalies`、`#goalie-splits` | 合理（第一眼） | 已上站（來源 NHL 官方 API `api-web.nhle.com`＋ESPN 核對）。 |
| 傷停與回歸摘要 | 採用 | 有 | `hockey-v2-preview.html` `#injuries` | 合理（前段） | 已上站。 |
| 同場地近況（客隊客場、主隊主場）與整體近況 | 採用 | 有 | `hockey-v2-preview.html` `#venue`、`#form` | 合理 | 已上站。 |
| 本季、上季、前季交手紀錄 | 採用 | 有 | `hockey-v2-preview.html` `#h2h` | 合理（前段） | 已上站。 |
| 全季進失球、勝負分布與空門球 | 採用 | 有 | `hockey-v2-preview.html` `#goals` | 合理 | 已上站。 |
| 全季各節得失球（第 1／2／3 節） | 採用 | 有 | `hockey-v2-preview.html` `#periods` | 合理 | 已上站。 |
| 全季射正與被射正、多打少（PP%）與少打多（PK%） | 採用 | 有 | `hockey-v2-preview.html` `#shots`、`#special` | 合理 | 已上站。 |
| 賽程、休息天數、背靠背與移動距離 | 採用 | 有 | `hockey-v2-preview.html` `#schedule` | 合理 | 已上站。 |
| 全季主要得分球員（進球、助攻、積分） | 採用 | 有 | `hockey-v2-preview.html` `#skaters` | 合理 | 已上站。 |
| 本場盤口與近十場過倒（含精簡運彩盤表） | 採用 | 有 | `hockey-v2-preview.html` `#odds` | 合理（最底段） | 已上站。 |
| 5 對 5 預期進球（xGF／xGA）與進階控球（CF%） | 雙 AI 建議（次要） | 無（還沒做） | 尚未上站 | 若補上放 `#shots` 明細 | **嚴禁 MoneyPuck／Daily Faceoff**。**允許來源**：NHL 官方 play-by-play API（`api-web.nhle.com/v1/gamecenter/{id}/play-by-play`，含每次射門座標與強度）自行彙算 5v5 射門嘗試（Corsi）與高危險區射門，並以 Hockey-Reference 公開球隊頁作第二來源核對。 |
| 本場主裁判名單與吹罰次數 | 雙 AI 建議（次要） | 無（還沒做） | 尚未上站 | 若補上放 `#schedule` 之後 | **允許來源**：NHL 官方 gamecenter `right-rail`／`boxscore` API（開賽前公布 referees），歷史吹罰次數由本季 NHL 官方 API 完賽資料彙總，並以 Scouting The Refs 公開統計核對。 |

---

## 四、網球（ATP 男子職網／WTA 女子職網）
資料來源檔案：`2026-12-23-tennis-data-list/comparison-and-adoption.md`、`tennis-v2-preview.html`、`assets/tennis-v2.js`

| 項目 | 雙 AI 判定 | 目前網站有無顯示 | 頁面與區塊 | 位置是否合理 | 未顯示原因／缺項真實來源與取得方式 |
|---|---|---|---|---|---|
| 第一眼必看（世界排名、場地別、近 52 週該場地戰績、對戰摘要） | 採用 | 有 | `tennis-v2-preview.html` `#first` | 合理（最前段） | 已上站。 |
| 生涯逐場交手（含近三年標示與場地別） | 採用 | 有 | `tennis-v2-preview.html` `#h2h` | 合理（前段） | 已上站。 |
| 近期戰績（近十場不分場地，含對手排名與比分） | 採用 | 有 | `tennis-v2-preview.html` `#form` | 合理 | 已上站。 |
| 盤局結構與搶七紀錄（直落二／打滿三盤／搶七率／平均總局數） | 採用 | 有 | `tennis-v2-preview.html` `#sets` | 合理 | 已上站。 |
| 發球與接發球（一發進球率、一發／二發得分率、保發率、破發率、巡迴賽平均對照） | 採用 | 有 | `tennis-v2-preview.html` `#serve` | 合理 | 已上站（含 Jeff Sackmann 公開資料庫與官方統計對照）。 |
| 體能與賽程休息（近 7/14 天場數、近況退賽紀錄） | 採用 | 有 | `tennis-v2-preview.html` `#load` | 合理 | 已上站。 |
| 賽事種子序（`seed`）與本屆晉級路徑（`event.path`） | 雙 AI 建議 | 欄位在，目前為空（聯合盃團體賽無個人種子） | `tennis-v2-preview.html` `#first`、`#load` | 合理 | 巡迴賽個人賽開打時可從 ATP／WTA 官方籤表 JSON（`atptour.com`／`wtatennis.com` 公開賽程 API）與 ESPN Tennis scoreboard 雙來源抓取補入。 |
| 比賽場地天氣（室外場風速／氣溫／濕度） | 雙 AI 建議 | 無（還沒做） | 尚未上站 | 可放 `#first` 場地資訊旁 | **允許來源**：Open-Meteo 免費 API（以舉辦城市座標查詢室外場當日氣溫與風速，室內場標註「室內免受風雨影響」）。 |
| 國際盤參考 | 採用 | 有（無盤口時標未提供） | `tennis-v2-preview.html` `#odds` | 合理（最底段） | 已上站。 |

---

## 五、美式足球（NFL）
資料來源檔案：`yuncai101-workspace`、`101-reports-archive/nfl-spec*`、經典頁 `index.html`／`schedule.html`／`results.html`

| 項目 | 目前網站有無顯示 | 頁面與區塊 | 位置是否合理 | 未顯示原因／缺項真實來源與取得方式 |
|---|---|---|---|---|
| 賽程、比分、休息與賽程、國際盤／運彩盤、達陣與賽前數據 | 經典頁有；v2 未獨立開頁 | `index.html?game=`、`schedule.html`、`results.html` | 經典頁完整；v2 尚未遷移 | v2 第一期先做冬季四球種（籃球／足球／冰球／網球）；後續擴充 v2 NFL 單場頁時可直接沿用現有 `today.json`、`nfl-history`、`nfl-touchdowns.json`，並以 **ESPN NFL API**（`site.api.espn.com/apis/site/v2/sports/football/nfl/`）＋ **nflverse 公開 GitHub 資料集（CC-BY）**＋ **Open-Meteo 室外球場風速天氣** 做雙來源核對，補齊四分衛狀態、傷兵報告、紅區效率、三檔轉換率與裁判組。 |

---

## 六、後續補齊優先順序建議（依站主「真數據優先、盤口放最後」原則）
1. **第一優先（站內已有資料、零新爬蟲）**：把 `data/football-xg/` 的預期進球（xG／xGA）接進 `football-v2` 單場頁 `#shots` 區塊。
2. **第二優先（免費開放官方 API）**：
   - 接入 **Open-Meteo** 補齊足球室外場與網球室外場的開賽氣溫、降雨與風速。
   - 接入 **Wikidata SPARQL** 補齊足球主帥與換帥紀錄。
   - 開放 NCAA 球員保留英文原名（比照 NBA／足球），立刻讓 60 場 NCAA 單場頁都有主力球員數據。
3. **第三優先（賽事開打時接入）**：非英超（西／義／德／法）傷停名單、網球個人賽種子序與晉級路徑、NHL 5v5 射門嘗試（由 NHL 官方 play-by-play 自算）、NFL 遷移至 v2 版面。
