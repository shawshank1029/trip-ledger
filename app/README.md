# 旅帳 App（Google Apps Script）

這裡是旅帳記帳網頁 App 的 Google Apps Script 程式碼。repo 根目錄的其他檔案是「我的旅帳」列表網站（GitHub Pages），只負責把每一趟的 Apps Script 網頁嵌進頁面；真正記帳、結算的程式在這個 `app/` 資料夾。

目前版本：**Beta v0.15**（版號只寫在 `gas/App.html` 開頭的 `APP_VERSION`，每一頁底部會顯示「旅帳 Beta v0.15」）。版本紀錄見根目錄的 [`CHANGELOG.md`](../CHANGELOG.md)。

## 檔案

| 檔案 | 在 Apps Script 裡的名稱 | 用途 |
|---|---|---|
| `gas/Code.js` | `Code.gs` | 網頁入口 `doGet` 與前端呼叫的伺服器函式 |
| `gas/SheetStore.js` | `SheetStore.gs` | 讀寫試算表（設定、App資料、收據明細），同步「工作表1」、結算 |
| `gas/Parser.js` | `Parser.gs` | 解析「記帳 …」指令 |
| `gas/Money.js` | `Money.gs` | 金額、匯率換算與分攤計算 |
| `gas/Receipt.js` | `Receipt.gs` | 呼叫 Gemini 辨識收據 |
| `gas/ReceiptMath.js` | `ReceiptMath.gs` | 收據品項、稅與折扣的計算 |
| `gas/Index.html` | `Index.html` | 頁面骨架（含底部版號位置） |
| `gas/Styles.html` | `Styles.html` | 樣式 |
| `gas/App.html` | `App.html` | 前端畫面與互動 |
| `gas/appsscript.json` | `appsscript.json` | Apps Script 專案設定 |
| `tests/*.test.js` | （不上傳） | Node 單元測試 |

## 設定說明

- 這是**綁定在試算表上**的 Apps Script 專案（從試算表的「擴充功能 → Apps Script」建立），程式用 `SpreadsheetApp.getActiveSpreadsheet()` 取得試算表。`SheetStore.gs` 裡的 `SPREADSHEET_ID` 預設留空，只有獨立專案才需要填。
- 行程名稱、日期、匯率、成員名單都存在試算表的「設定」頁，不在程式碼裡。`DEFAULT_MEMBERS` 只在「設定」沒有成員、而且「工作表1」也讀不到名字時才會用到。
- 收據辨識的 Gemini 金鑰存在 Apps Script 的「指令碼屬性」`GEMINI_API_KEY`，不在程式碼裡。

## 跑測試

需要 Node.js（不需要安裝套件）：

```bash
cd app
node tests/ledger.test.js
node tests/custom_split.test.js
node tests/fill_rest.test.js
```

## 上線方式

1. 打開該趟試算表 →「擴充功能」→「Apps Script」。
2. 把有改動的檔案內容整份貼上對應檔案（`.js` 在 Apps Script 顯示為 `.gs`），存檔。
3. 右上「部署」→「管理部署作業」→ 點既有部署的鉛筆圖示 →「版本」選「建立新版本」→「部署」。
4. 網頁應用程式的 `/exec` 網址不會變，列表網站與主畫面圖示都不用改。
5. 手機上請把旅帳從背景完全關閉後重開，才會載入新版畫面；底部的版號可以用來確認是否已是新版。

每次上線後，請同步更新 `gas/App.html` 的 `APP_VERSION`、`CHANGELOG.md`，並打上版本標籤（例如 `v0.14-beta`）。
