# 愚者宮廷 · 暮鐘鎮

獨立的 Discord 文字 RPG 測試專案。第一步先驗證個人對話和按鈕。沒有共用拉霸機的應用程式、資料或金鑰。

## 測試範圍

僅在本機設定的單一測試伺服器與指定頻道中運作。所有操作均核對應用程式、群與頻道，按鈕另外核對玩家。其他頻道、私訊與討論串不會執行。群指令若需從其他頻道的選單隱藏，另在伺服器整合設定中只開放上述頻道。

## 本機啟動

1. 使用 Node.js 24，執行 `npm ci` 與 `npm test`。
2. 使用專用 Discord 測試應用程式，透過 Guild Install 安裝 bot 與 applications.commands，確保能查看測試頻道。使用 Gateway，Interactions Endpoint URL 保持空白，不用特權意圖。
3. 將 .env.example 複製為 .env，在本機填入 `DUSKBELL_APP_ID`、`DUSKBELL_BOT_TOKEN`、`DUSKBELL_GUILD_ID` 和 `DUSKBELL_CHANNEL_ID`。請勿提交或傳送權杖。
4. 初次安裝或指令變更後執行 `npm run register`，只新增或更新此機器人在測試群的 /城鎮。
5. 執行 `npm start`。在指定頻道輸入 /城鎮，再按「敲一下暮鐘」。回覆只對本人可見。關閉程序即離線。

遊戲企劃與靜態參考圖保留於本機，供開發討論。尚未開放角色存檔或正式玩法。
