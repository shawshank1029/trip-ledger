# 旅帳

這是旅帳的 iPhone 主畫面殼。首頁是行程清單，每一趟再打開自己的分帳頁。頁面本身不記帳，只把現有的旅帳網頁放進全螢幕 iframe。資料仍在原來的 Google 試算表，這裡沒有另外一份帳。

分享清單時使用這一個網址：

https://shawshank1029.github.io/trip-ledger/

每一趟也有自己的網址，例如 `https://shawshank1029.github.io/trip-ledger/2026-12-hakuba/`。不要另做 LINE 或 Discord 專用網址，也不要加上 `openExternalBrowser=1`。

## 行程清單

`trips.json` 是行程的唯一來源。首頁讀這份檔案，一張卡片顯示名稱與日期（例如 12/26–1/1），連到 `./<slug>/`。

進行中與尚未開始的行程排在前面，依開始日由早到晚。已結束的排在後面，顏色變淡，並標示「已結束」。行程不會因為結束而消失。

## 新增一趟旅行

在儲存庫執行：

```bash
node scripts/add-trip.mjs <slug> <名稱> <開始日> <結束日> <ledgerUrl>
```

名稱和網址請加上引號：

```bash
node scripts/add-trip.mjs 2026-12-hakuba "白馬 分帳 2026" 2026-12-26 2027-01-01 "https://script.google.com/macros/s/…/exec"
```

- `slug` 必須符合 `^\d{4}-\d{2}-[a-z0-9-]+$`，而且不能與現有行程重複。
- 開始日、結束日是 `YYYY-MM-DD`，開始日不能晚於結束日。
- `ledgerUrl` 是這趟分帳的 https 網址。
- 指令會把行程加進 `trips.json`，並從範本產生 `<slug>/index.html` 與 `<slug>/manifest.webmanifest`。

## 加入主畫面

清單與每一趟都使用同一個主畫面殼。

1. 用 iPhone 的 Safari 打開清單，或打開某一趟的網址。
2. 點「加入主畫面」，依畫面說明操作。
3. 點底部的「分享」，再點「加入主畫面」。
4. 若看得到「打開為網頁 App」，請保持開啟。
5. 從清單加入時，主畫面名稱是「旅帳」，圖示會打開清單。
6. 從某一趟加入時，名稱是該趟的名稱，圖示會直接打開那一趟。

從主畫面圖示打開時是全螢幕，不再顯示「加入主畫面」。某一趟的頁面左上角有「← 列表」，可回到清單。

## 在 LINE、Discord 或其他 App 內打開

頁面會試著用 `x-safari-https` 把同一個連結交給 Safari。這不是 Apple 公開保證的行為，App 可能會擋住。擋下來時，頁面會留在原地，並顯示「用 Safari 打開」與手動步驟。

已經在 Safari，或已經從主畫面圖示打開時，不會再跳轉。

## 更新快取版本

GitHub Pages 會把 JS 和 CSS 快取約 10 分鐘。改了樣式、腳本、manifest 或圖示之後，請換一個版本號，否則 Safari 可能拿新的 HTML 去配舊的 `app.js`，清單會停在「行程載入中」。

版本寫在 `version.txt`。頁面、腳本的 `import`、manifest 和圖示連結都帶同一個 `?v=`。

```bash
node scripts/bump-version.mjs 20261218-1
```

版本格式是 `YYYYMMDD-N`。這個指令會改 `version.txt`，並更新頁面、範本和 manifest 裡的 `?v=`。`trips.json` 不加版本參數，頁面讀它時使用 `cache: no-store`。

## 測試

```bash
npm test
npm run test:browser
```

## 開啟 GitHub Pages

到儲存庫的 Settings → Pages，來源選 Deploy from a branch，分支 `main`，資料夾 `/ (root)`。
