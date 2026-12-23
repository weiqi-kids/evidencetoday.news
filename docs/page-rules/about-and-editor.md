# 頁面規則：/about 與主編頁

實作細節（肖像 `<picture>`、作者 JSON-LD、meta card）見 [`../playbooks/editor-author-page.md`](../playbooks/editor-author-page.md)。本檔只講**定位與內容邊界**。

---

## /about（關於我們）

- 定位＝**本日有據的網站理念與健康知識處理方法介紹頁**。
- 應說明：網站宗旨、健康資訊處理方法、證據與主編觀點的分層、內容形式、聯絡方式。
- **不應**寫成保健食品觀念頁、商品導購頁或主編個人履歷頁。
- 若涉及保健食品，只能作為健康議題中的其中一類，不可成為頁面主軸。
- 主編個人方法的詳細說明連到 `/authors/luo-yang/`，不在 `/about` 展開。

## 主編頁（`/authors/luo-yang/`）

- 定位＝**主編介紹與內容信任頁**，不是個人履歷頁，也不是保健食品說明頁。
- 應說明：創辦原因、主編角色與把關方式、Podcast 與代表內容（文章與短影音）。
- 語氣自然、可直接對讀者溝通，可適度第一人稱說明動機與方法；段落長度以**手機快速掃讀**為優先。
- 「Podcast 與代表內容」維持**精選**列表，不要一次列出全部文章造成閱讀壓力。
- 可依內容重疊度刪減段落，優先保留必要信任訊號（身分、背景、Podcast、聯絡、精選內容）。
- 主編觀點可作為第五層判讀，但**不得包裝成研究結論**。
- 不應反覆聚焦保健食品，也不應寫成商品導購或個人廣告。
- **醫療聲明與利益揭露由全站政策頁承接**，不在主編頁重複堆疊（見 [`../playbooks/legal-notices.md`](../playbooks/legal-notices.md)）。

## 專業背景敘述的紅線

- 照實寫「背景／研究」，**不得浮誇成「執業醫師」等未經證實的執照宣稱**（YMYL 與不實醫療宣稱紅線）。
- 三處敘述須一致：`src/data/authors.ts` 的 `description`、`src/data/policies/about.md` 主編簡介、作者頁敘述。改一處要同步。

> 2026-12-22：`/about` 文字仍只寫在 `src/data/policies/about.md`（每節包 `<section class="ab">`），排版全在 `src/pages/about.astro`。證據分層的階梯靠 `ol` 的第 1–5 項順序上色，調整順序要一起改 CSS。

> 2026-12-24：主編頁順序為肖像與基本資料 → 為什麼做本日有據 → 代表文章（三組，照片左右交錯）→ Podcast → 短影音 → 專業背景。文字沿用原稿。共用規則見 [`../playbooks/editorial-layout.md`](../playbooks/editorial-layout.md)。
