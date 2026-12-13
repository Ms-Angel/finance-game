# finance-game

個人財務養成遊戲的 Android PWA。單機帳本，資料存在手機瀏覽器的 IndexedDB，可匯出／匯入 JSON 備份。

> 本 repo 只放程式碼與虛構測試資料。真實財務資料與匯出的備份檔不得提交（見 `.gitignore`）。

## 常用指令

```
npm install
npm run dev        # 開發伺服器（同網段手機可連）
npm test           # 財務核心自動測試（V0.3 驗收案例）
npm run build      # 型別檢查＋建置到 dist/
npm run preview    # 預覽建置結果
npm run icons      # 重新產生暫代圖示
```

開發模式加上 `?dev` 參數，快速記帳送出時會顯示耗時與點擊次數。

## 結構

| 路徑 | 內容 |
|---|---|
| `src/core/` | 財務核心（純 TypeScript，不依賴畫面）：型別、記帳分錄、餘額、預算計算、備份格式 |
| `src/storage/` | 儲存層介面 `LedgerRepository`，IndexedDB（Dexie）與記憶體實作 |
| `src/app/` | `LedgerService`：串接核心與儲存層 |
| `src/ui/` | React 畫面 |
| `tests/` | 自動測試（含 F01–F08） |

## 記帳模型

每筆交易由「帳戶分錄」與「分帳分錄」組成，餘額一律即時加總：

- 未分配 ＝ 現金與銀行合計 − 所有分帳（含待繳卡費準備）
- 刷卡：卡債增加；用途分帳減少，同額移入該卡待繳卡費準備
- 繳卡費：銀行減少、卡債減少、待繳卡費準備減少（不再算支出）

## 部署

推送到 `main` 後，GitHub Actions 會跑測試、建置並發布到 GitHub Pages（repo 設定 → Pages → Source 選 GitHub Actions）。
