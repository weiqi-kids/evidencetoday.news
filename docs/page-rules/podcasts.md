# 頁面規則：Podcast（/podcasts）

節目名稱固定為「喜聞樂健」，定位為每集約 15 分鐘的健康觀念與健康知識分享。

---

## 頻道頁

- `/podcasts/` 需包含**節目定位說明**，不可退化成純播放器清單。
- 列表與首頁 Podcast 區塊統一使用 `getPublishedPodcasts()`，避免重複顯示測試檔或舊檔。
- 去重優先使用 `episodeNumber`，缺少時回退到 slug。
- 列表與首頁「最新單集」排序使用 `updatedDate ?? publishDate`，確保更新後能自動成為最新單集。

## 單集頁

- 至少含：播放器、內容摘要、本集重點。
- 後段以「內容摘要」「本集重點」為主；**Show Notes / 本集段落可留在資料層但不在前台渲染**。
- 播放器優先用 `embedUrl` 指向 Firstory 內嵌播放器（`https://open.firstory.me/embed/story/...`）。
- 暫時沒有 `embedUrl` 時，用 `externalUrl` 作為外部收聽連結；**不要放不可互動的假播放器區塊**。

## slug 規則（踩過坑）

- **任何**指向 Podcast 單集頁的連結都要用 `stripPodcastSlug()` 產生 slug，**不可用 `stripExt()`**。
- `stripExt()` 僅保留給 articles / myths / ingredients / videos / news 等非 Podcast 路由。
- Podcast 卡片連結必須使用父層傳入的 `href`，不可在卡片元件內推導或覆蓋。

## JSON-LD

- 單集頁使用 `PodcastEpisode` schema。
- `author` / `creator` 為「羅揚」；`partOfSeries` 為「喜聞樂健」；`publisher` 為「本日有據」。
- `AudioObject`：有 MP3 direct URL 時，用 frontmatter 的 `audioUrl` 輸出 `contentUrl`。
- Firstory `embedUrl` **只作為播放器 `embedUrl`**，不可誤填成 `contentUrl`。
- Firstory `externalUrl` 作為外部收聽頁，可用於 `AudioObject.url` / `sameAs`。
- `duration` 用 `parseDurationToIso()` 轉 ISO 8601（同時支援 `MM:SS` 與 `HH:MM:SS`）。
- **不得填不存在或無法公開存取的 MP3 URL。**

## 版面（2026-12-24）

- 頻道頁：最新一集放大在最上面，下方「更早的集數」不重複列出最新一集。
- 單集頁：封面在左，集數、標題、說明、播放器在右；下面左「本集重點」、右「內容摘要」。
- 標題用 `podcastTitle()` 去掉「EP｜節目名」前綴，集數另外顯示。
- 共用規則見 [`../playbooks/editorial-layout.md`](../playbooks/editorial-layout.md)。
