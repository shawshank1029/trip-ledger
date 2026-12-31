# 旅帳 App（Google Apps Script）

這裡是旅帳記帳網頁 App 的 Google Apps Script 程式碼。repo 根目錄的其他檔案是「我的旅帳」列表網站（GitHub Pages），只負責把每一趟的 Apps Script 網頁嵌進頁面；真正記帳、結算的程式在這個 `app/` 資料夾。

目前版本：**Beta v0.20**（版號只寫在 `gas/App.html` 開頭的 `APP_VERSION`，每一頁底部會顯示「旅帳 Beta v0.20」）。版本紀錄見根目錄的 [`CHANGELOG.md`](../CHANGELOG.md)。

## 檔案

| 檔案 | 在 Apps Script 裡的名稱 | 用途 |
|---|---|---|
| `gas/Code.js` | `Code.gs` | 網頁入口 `doGet` 與前端呼叫的伺服器函式 |
| `gas/SheetStore.js` | `SheetStore.gs` | 讀寫試算表（設定、App資料、收據明細、匯率紀錄），同步「工作表1」、結算、每日匯率與意見回饋 |
| `gas/Parser.js` | `Parser.gs` | 解析「記帳 …」指令 |
| `gas/Money.js` | `Money.gs` | 金額、匯率換算與分攤計算 |
| `gas/Receipt.js` | `Receipt.gs` | 呼叫 Gemini 辨識收據 |
| `gas/Rate.js` | `Rate.gs` | 解析 HaoRate 開放資料，取出台銀日圓現鈔賣出匯率（v0.18 新增） |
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
node tests/sync_edit_delete.test.js
node tests/receipt_groups.test.js
node tests/rates_feedback.test.js
node tests/currency.test.js
node tests/currency_display.test.js
```

## 上線方式

1. 打開該趟試算表 →「擴充功能」→「Apps Script」。
2. 把有改動的檔案內容整份貼上對應檔案（`.js` 在 Apps Script 顯示為 `.gs`），存檔。
3. 右上「部署」→「管理部署作業」→ 點既有部署的鉛筆圖示 →「版本」選「建立新版本」→「部署」。
4. 網頁應用程式的 `/exec` 網址不會變，列表網站與主畫面圖示都不用改。
5. 手機上請把旅帳從背景完全關閉後重開，才會載入新版畫面；底部的版號可以用來確認是否已是新版。

每次上線後，請同步更新 `gas/App.html` 的 `APP_VERSION`、`CHANGELOG.md`，並打上版本標籤（例如 `v0.14-beta`）。

## 每日匯率（v0.18 起）

- 匯率來源：HaoRate 開放資料（<https://app.haotool.org/ratewise/open-data/>）整理的臺灣銀行牌告，取「日圓、臨櫃現鈔、銀行賣出」的價格，也就是用台幣買日圓現鈔的價格（1 日圓 = 多少台幣）。先讀 `https://app.haotool.org/ratewise/api/v3/summary.json`；失敗時改讀 GitHub 鏡像 `https://raw.githubusercontent.com/haotool/app/data/public/rates/v3/current.json`，再依序取得 manifest 與臺灣銀行的 snapshot。
- 抓到的匯率寫進試算表新分頁「匯率紀錄」（日期、JPY現鈔賣出、來源、抓取時間），日期以 Asia/Taipei 計算，一天一列。週末或假日銀行沒有更新時，抓到的是最近一次牌告。
- 新帳的匯率：用帳目「日期」當天的紀錄；沒有就用之前最近一天。完全沒有可用紀錄時，會先抓一次今天的匯率，而且只用於日期是今天或之後的帳。仍然沒有時，沿用「設定」頁的匯率。
- 每筆帳的匯率記在「App資料」最後一欄「匯率」（第 15 欄，原本 14 欄順序不變）。這一欄空白的帳（v0.18 以前記的帳）一律沿用設定頁匯率，不會被補寫或改動。
- 修改帳目時，只有日期、金額或幣別改變才重新決定匯率；只改支付者、分攤、項目等會保留原本的匯率。台幣帳不使用匯率。
- 「工作表1」：有自己匯率的日幣帳，E 欄寫該筆匯率、F 欄為 `=D{r}*E{r}`；其他日幣帳維持 E 欄空白、F 欄 `=D{r}*E$2`。
- 設定頁的「立即更新匯率」可以手動抓一次。

### 一次性設定：`installDailyRateTrigger()`

上線 v0.18 後，請在 Apps Script 編輯器手動執行一次 `installDailyRateTrigger()`，建立每天約 10:00（Asia/Taipei）自動執行 `fetchDailyRate` 的觸發條件。重複執行不會建立重複的觸發條件。這個函式不會在部署或開啟 App 時自動執行。第一次執行 `installDailyRateTrigger`、`fetchDailyRate` 或在設定頁按「立即更新匯率」時，Google 會要求重新授權（新增「連線至外部服務」與「管理觸發條件」權限）。

## 意見回饋（v0.18 起）

- 設定頁的「意見回饋」可以選類型（問題／建議／其他）、填內容（必填，最多 1000 字）和名字（可不填）。
- 回饋會新增到集中試算表的「回饋」分頁，欄位為：時間、旅程、類型、內容、名字、App版本、已整理。「時間」是 ISO 格式、Asia/Taipei 時區；「已整理」留空。
- 集中試算表 ID 寫在 `SheetStore.gs` 的 `FEEDBACK_SPREADSHEET_ID`。公開版本留空，此時表單顯示「回饋功能尚未設定」；線上版本另外填入，不要提交到 GitHub。
- 內容、名字和旅程名稱會去掉前後空白並限制長度；開頭是 `=`、`+`、`-`、`@` 時會在前面加上 `'`，避免被試算表當成公式。

## 「明細」頁的收據母項（v0.17 起）

- 相同「收據id」的帳目會收合成一個母項；只有一個品項的收據也一樣。沒有「收據id」的帳目維持原本顯示。
- 店名優先讀取「收據明細」的「店家」，其次是備註中「 · 」前面的文字，都沒有時顯示「收據」。
- 母項合計是目前剩下的子項加總。展開後可刪除單項，或按「刪除整張收據」；整張刪除會逐項沿用原本的刪除與「工作表1」同步流程。
- 原始的「收據明細」紀錄會保留，不會因為刪除整張收據而清除。

## 與「工作表1」的同步（v0.16 起）

- 在 App 新增帳目時，「工作表1」會新增一列，並在該列 Z 欄寫入這筆帳的 id（Z1 標題為「App帳目id」，字色淺灰）。
- 在 App 修改帳目時，用 Z 欄的 id 找到對應列並更新：日期、項目、類型、金額（日幣寫 D 欄，台幣寫 F 欄）、備註、平分人數、各人分攤、支付者。F、I、J、K 欄的公式不動。
- 在 App 刪除帳目時，清除對應列的資料（保留公式），不刪整列。
- 找不到連結的帳：修改時若能用「日期＋項目＋金額＋支付者＋分攤」唯一對到一列尚未連結的資料，就更新那一列並補上 id；完全找不到才新增一列。刪除時若找不到連結，不動「工作表1」。對應不明確時不寫入，並在 App 顯示提醒。

### 一次性連結舊資料：`linkSheet1Rows()`

舊帳目在 Z 欄還沒有 id，所以上線 v0.16 後請手動執行一次連結：

1. 打開 Apps Script 編輯器，上方函式選單選 `linkSheet1Rows`，按「執行」。不帶參數就是**試跑**，只在「執行記錄」列出結果，不會寫入任何資料。
2. 看記錄：確認「可連結」的列正確，並檢查「無法判斷」「找不到對應」的項目。
3. 確認沒問題後，在編輯器暫時執行 `linkSheet1Rows(false)`（例如新增一個小函式 `function linkSheet1RowsWrite() { return linkSheet1Rows(false); }` 再執行它），才會把 id 寫進 Z 欄。
4. 再執行一次 `linkSheet1Rows()`，確認「原本已連結」的數量正確。

這個函式不會在部署或開啟 App 時自動執行。只連結兩邊都只有一筆、內容完全一致的資料；重複或找不到的只列出，不會猜。

## 當地幣別（v0.19 起）

- 在設定頁的「當地幣別」選擇這趟旅程的外幣，請在出發前、還沒有外幣帳目時選好。可選：日圓（JPY）、美元（USD）、歐元（EUR）、韓元（KRW）、泰銖（THB）、港幣（HKD）、人民幣（CNY）、英鎊（GBP）、澳幣（AUD）、加幣（CAD）、紐幣（NZD）、新加坡幣（SGD）、瑞士法郎（CHF）、菲律賓披索（PHP）、印尼盾（IDR）、越南盾（VND）、馬來西亞幣（MYR）。
- 選擇存在「設定」頁的 `當地幣別`。沒有這一列時當作日圓。有任何外幣帳目後就不能再更改。
- 新旅程如果有「工作表1」，可以把 D1 標題改成當地幣別名稱（例如「韓元」）；程式一律讀寫 D 欄。既有旅程保留「日幣」即可。
- 日圓、韓元、越南盾、印尼盾的金額是整數；其他外幣可以到小數第 2 位。
- 每日匯率會抓當地幣別的台銀現鈔賣出。非日圓旅程第一次抓匯率時，「匯率紀錄」會加上第 5 欄「幣別」；舊資料沒有這一欄，視為日圓。
- 設定頁的「匯率」仍是抓不到每日匯率時的備用匯率。新旅程請填當地幣別的匯率，不要沿用日圓的 0.21。

## 匯率顯示與指令說明（v0.20 起）

- 非日圓旅程：頁首與表單顯示所選日期（頁首在其他頁面用今天）當天或之前最近一筆同幣別的每日匯率；沒有紀錄時顯示設定頁的備用匯率。日圓旅程維持原本顯示。
- 尚未有外幣帳目時更改當地幣別，儲存後會自動抓取新幣別的匯率來更新備用匯率。抓不到時會提示填寫新幣別的匯率。
- 指令範例與說明會使用當地幣別，例如韓元用「₩12000」或「12000韓元」，美元用「US$12.34」或「12.34美元」。原有的「¥3000」「3000日幣」仍代表這趟的當地幣別。
