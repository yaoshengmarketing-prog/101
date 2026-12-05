# 每場比賽對帳紀錄

每天台灣時間 05:40 審計 NBA、英超、西甲、義甲、德甲、法甲和 NFL 例行賽。聯賽檔名採 `{league}-{season}.json`，球季年度沿用盤口歷史的命名，例如 `nba-2026.json`。每場曾經由 ESPN 回報完賽的比賽占一行，依開賽時間及賽事 ID 排序。聯賽檔只有在內容有變時才更新，每次成功對帳的時間記在 `summary.json` 的 `auditedAt`。

## 場次欄位

| 欄位 | 意義 |
| --- | --- |
| `id`、`league`、`start`、`away`、`home` | ESPN 賽事 ID、聯賽、ISO 開賽時間及客主隊代碼。NBA 沿用網站隊碼，足球用 ESPN 球隊 ID，NFL 用 ESPN 縮寫。 |
| `scheduleDate`、`week`、`endedAt` | ESPN 賽程查詢日、NFL 例行賽週次、ESPN 提供的完賽時間。後兩項有資料才記。 |
| `espn`、`stored`、`second` | 客隊、主隊順序的比分。比分缺漏用 `null`。自行保存的比分來自 NBA 或足球運彩紀錄，NFL 的 `stored` 一律為 `null`。 |
| `archiveScore`、`internationalScore` | 盤口歷史及國際盤所用的比分，有資料才記，也一併與 ESPN 核對。 |
| `scoreCheck` | 同有 ESPN 與第二來源，且所有可用比分相同為 `match`。任兩份比分不同為 `conflict`。缺第二來源在寬限內為 `pending`，逾時為 `single_source`。 |
| `taiwan`、`international` | 兩種盤口各自的 `status`、讓分及大小分的 `markets.spread`、`markets.total`，以及適用的 `reason`。國際資料另記 `source`，NBA 兩種玩法來源不同時另列 `marketSources`。 |
| `excluded`、`excludeReasons` | 比分衝突或從已重新讀取的 ESPN 賽程消失的場次，排除所有過盤率。原因代碼為 `score_conflict` 和 `vanished_from_schedule`。 |
| `firstSeenAt`、`taiwan.recordedAt` | 審計程式第一次看到這場完賽、第一次確認有本站運彩紀錄的時間（不是盤口實際抓取時間）。盤口何時抓到的證據是 git：`data/nba-lines`、`data/football-lines`、`data/odds-history` 每次變動都有帶時間的提交。 |
| `taiwan.confirmedAt`、`resolvedAt` | 確認未開盤，以及後續比分核對解除衝突的時間。 |

## 盤口狀態

- `recorded` 表示兩種玩法及結算所需的比分齊備。NBA 和足球的運彩比分來自本站實際計算過盤率所用的紀錄。NFL 需 ESPN 與 NFL 官網比分一致。
- `missing_odds` 表示缺少盤口。只缺一種玩法時會標 `missing_spread` 或 `missing_total`。已出現在運彩清單但未收錄為 `listed_not_captured`。缺少開盤證據為 `offer_unverified`。NFL 無法對照的運彩隊名會標 `team_unmapped`，並列入摘要。
- `missing_score` 表示已有盤口，仍缺可用來結算的比分。比分有衝突時也會標記 `score_conflict`。
- `before_record` 表示比該聯賽最早的運彩紀錄還早，只適用於運彩。NBA 和足球的運彩封存若與盤口歷史不一致，`reason` 為 `sources_disagree`，有其他缺漏細節時保存在 `missingReason`。
- `pending` 表示資料仍可能在 36 小時內補齊。寬限從 ESPN 提供的完賽時間起算。ESPN 省略完賽時間時，以開賽後 4 小時估算完賽時間，因此首次回補的舊場不會被誤判為待核對。逾時只剩 ESPN 作為外部比分來源的 `single_source` 場次會列入摘要，已有合格盤口與結算比分的玩法仍可計算。
- `not_offered` 表示寬限後，運彩「已結束」清單有同聯賽同日的其他賽事，確定該日分頁範圍已涵蓋，該場缺席且本站沒有運彩紀錄。此時記 `absent_from_taiwan_finished_list`。NFL 的運彩來源不同，沒有這項清單判定。

NBA 第二比分來源是依美東日期比對的 Basketball Reference，國際終盤取本站 NBA 快取的 Pinnacle 或 ESPN DraftKings。足球用 football-data 的全場比分與 `AHCh` 終盤讓球，只有 CSV 提供終盤大小 2.5 球的報價時才記該玩法。NFL 比分用 NFL 官網例行賽週頁。NFL 目前沒有國際盤過盤率管線，國際欄位標 `not_tracked`，不算缺漏；NFL 也不回補整季，只從運彩盤口開始記錄的那一週起對帳（帳本在第一場有運彩盤口的比賽完賽前是空的）。

既有 `recorded` 與 `not_offered` 會保留。比分衝突需要第二來源及曾有比分的來源重新核對一致才解除。重查 ESPN 當天清單時若找不到原有完賽，保留該行並標排除。排除適用於國際盤和運彩盤，各玩法還會略過沒有實際盤口、沒有有效比分或走盤的場次。

## 摘要與排程

聯賽的 `taiwanRecordStart` 是本季運彩紀錄及盤口歷史中最早的開賽時間，只會往前移。`summary.json` 的 `recordStart` 同步列出。尚無紀錄時為 `null`，這時 `eligibleGames` 為 0。`eligibleGames` 是運彩狀態已定案的場次數（`recorded`、`missing_odds`、`missing_score`、`not_offered`），不含 `pending` 與 `before_record`，所以 `recordedGames + missing + notOffered = eligibleGames`。摘要也列出 `finalGames`、運彩的 `recordedGames`、`missing`、`notOffered`、比分或盤口仍在等待的 `pending`、`conflicts`、`singleSource`、`vanished`、`internationalMissing` 及 NFL 的 `unmappedTeams`。

首次對帳逐日回補。往後重查尚待核對的賽程日期、今天和前三日，並用 `scheduleThrough` 補查上次成功寫帳後漏跑的日期。任一 ESPN 日期失敗時整次保留原帳本並回傳 1。有比分衝突會寫入排除紀錄後回傳 2。其他已完成的審計回傳 0，缺漏照樣列在摘要和 CLI 清單。聯賽檔與摘要寫入前先全部準備好，最後才逐檔原子替換。

## 過盤率的樣本門檻

運彩讓分和大小分各自計算，每隊每種玩法的有效樣本達 10 場才顯示百分比。命中率的抽樣誤差約為 ±50/√n 個百分點（一個標準差），8 場約 ±17.7、10 場約 ±15.8、20 場約 ±11。不到 10 場時，單場結果就可能帶來超過 10 個百分點的差異。「近 10 場」也是媒體常用的尺度。門檻若提高到 20 場，以目前開始記錄的時點估算，NBA 約要等到一月底，足球約要等到四月，球季相當長一段時間會維持「累積中」。
