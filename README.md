# 愚者宮廷 · 暮鐘鎮

《四王遺夢》是給小型好友社群的 Discord 文字 RPG。每天花 8～15 分鐘，沿著王陵、生活或查案路線推進故事。單人能通關，兩年養成，無到期清檔。

**從 [開工清單](HANDOFF.md) 開始。** 目前已實作私人城鎮入口與敲鐘按鈕。下一步是讓新角色走完第一晚，隔天回來能接續存檔。

| 要查什麼 | 專案文件 |
| --- | --- |
| 玩法、數值與經濟 | [V3 企劃](docs/Duskbell-Game-Design-v3.md) · [PDF](docs/Duskbell-Game-Design-v3.pdf) |
| 角色、王陵與產圖 | [十張定稿參考圖冊](docs/mockups/duskbell-guide.pdf) · [美術規則與原圖](docs/art-direction.md) |

## 測試範圍

僅在本機設定的單一測試伺服器與指定頻道中運作。所有操作均核對應用程式、群與頻道，按鈕另外核對玩家。其他頻道、私訊與討論串不會執行。群指令若需從其他頻道的選單隱藏，另在伺服器整合設定中只開放上述頻道。

## 本機啟動

1. 使用 Node.js 24，執行 `npm ci` 與 `npm test`。
2. 使用專用 Discord 測試應用程式，透過 Guild Install 安裝 bot 與 applications.commands，確保能查看測試頻道。使用 Gateway，Interactions Endpoint URL 保持空白，不用特權意圖。
3. 將 .env.example 複製為 .env，在本機填入 `DUSKBELL_APP_ID`、`DUSKBELL_BOT_TOKEN`、`DUSKBELL_GUILD_ID` 和 `DUSKBELL_CHANNEL_ID`。請勿提交或傳送權杖。
4. 初次安裝或指令變更後執行 `npm run register`，只新增或更新此機器人在測試群的 /城鎮。
5. 執行 `npm start`。在指定頻道輸入 /城鎮，再按「敲一下暮鐘」。回覆只對本人可見。關閉程序即離線。

正式程式獨立使用暮鐘鎮專用的應用程式、資料與金鑰。開發時可先執行 `npm test`，無須連線或註冊指令。企劃與角色圖供內部討論，對外發布前須確認授權。
