# 台灣運彩旁聽每日步驟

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
