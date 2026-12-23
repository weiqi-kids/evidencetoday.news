# Playbook：首頁修改

全站共用的版面語言、標題換行、短影音元件見 [`editorial-layout.md`](./editorial-layout.md)。本檔只講首頁。

## 何時看這份

- 修改 `src/pages/index.astro` 或 `src/components/blocks/SiteStats.astro`
- 改首頁區塊順序、JSON-LD、meta description

## 區塊（從上到下）

| 順序 | 區塊 | 構圖 |
|---|---|---|
| 1 | 頭條 | 最新一篇有封面的文章：大圖＋大標，下面三則小圖 |
| 2 | 闢謠 | 襯底色；左邊一則大圖，右邊純文字清單加判定 |
| 3 | 文章 | 一則寬圖加其餘格線 |
| 4 | 成分解析 | 直幅照片一排，手機與平板可橫滑 |
| 5 | 趨勢 | 依日期排的文字清單，只有最新一則有照片 |
| 6 | 短影音 | 直式封面一排，點了才載入播放器 |
| 7 | 健康專題 | 三組，每組一張插畫加專題連結；平板第三組左圖右文拉滿 |
| 8 | Podcast | 最新一集封面加說明 |
| 9 | 內容怎麼查證 | 做法說明與全站數字 |

- **沒有品牌口號區**：第一屏就是內容。唯一的 `<h1>` 是給螢幕閱讀器與搜尋引擎的站名說明（`.sr-only`），畫面上最大的字是頭條標題（`<h2>`）。
- **同一篇內容、同一張照片不在首頁出現兩次**：後面的區塊要排除前面用過的。
- 區塊標題只寫分類名稱，右邊「全部 N 篇」的數字在 build 時計算，禁止寫死。

## 資料規則

- 前台只讀 `isPublicEntry(data)` 為真的內容。
- 封面一律經過 `resolveCover()`（`src/utils/local-cover.ts`）；大圖用 `'full'`、小圖用 `'card'`。沒有封面的內容不放進大圖位置。
- 趨勢標題用 `titleDisplay`（沒有才用 `title`），不要露出「健康雷達 日期：」這種長標。
- Podcast 連結用 `stripPodcastSlug()`。

## 數字（`SiteStats.astro`）

- 數字在 build 時計算並直接輸出成文字；來源數只算 `references[].url` 為 http(s) 的筆數，與 `check-spec` 同一判準，排程稿不算。
- 滾動動畫由元件內的 script 在捲到時才產生，標 `aria-hidden`；0–9 用 `::before` 畫，不寫進 DOM，爬蟲才不會讀到一串 0123456789。
- 「減少動態效果」開啟或沒有 JS 時直接顯示數字。

## SEO

- meta description 影響全站預設描述，改了要同步社群描述來源。
- JSON-LD（`WebSite`＋`Organization`）改動後用 Google Rich Results Test 驗證；寫錯不會讓 build 失敗。
- 首頁 OG 是靜態品牌圖，不走動態產圖。

## 驗證清單

```
- [ ] @390、@820、@1440 從頭看到最底
- [ ] 只有一個 <h1>；每個 <section> 有 aria-labelledby
- [ ] 沒有重複的文章或照片
- [ ] 短影音點封面才載入播放器
- [ ] pnpm build 零錯誤
```
