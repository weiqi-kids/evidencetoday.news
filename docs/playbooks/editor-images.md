# Playbook：前台編輯器的影像系統 + AI 輔助 + Zod 存檔 gate

> 2026-06 自 appi.news 反向移植的編輯器強化。本份說明影像（封面/內文）、AI 生圖/找圖/標籤/alt、
> 多檔單一 commit、以及「存檔前 Zod 驗證」的運作與設定。spine 核心（登入/面板/雙分頁/部署輪詢）見
> [`editor-spine.md`](./editor-spine.md)。

## 何時看這份

- 改封面欄位 `CoverField.svelte`、圖片選擇器 `ImagePicker.svelte`、內文編輯器 `BodyEditor.svelte` 的插圖流程
- 改影像工具：`image-compress.ts`、`image-upload.ts`、`git-commit.ts`、`list-images.ts`、`gen-session.ts`
- 改 AI 輔助：`tags-suggest.ts`、`ai-worker.ts`，或 `workers/ai-suggest/`（生圖/找圖/標籤/alt 端點）
- 改存檔驗證來源 `src/content.schemas.ts`、或表單欄位描述子 `src/utils/editor/seo-schema.ts`
- 把編輯器掛到新內容類型 / 調整某集合的封面欄位 key

## 一、單一真相 schema（`src/content.schemas.ts`）

6 個集合的 Zod schema 全部集中在 `src/content.schemas.ts`（用 `astro/zod`，瀏覽器/vitest 可打包）：

- `content.config.ts` 只負責 `defineCollection` 包裝，schema 全 import 自此。
- 編輯器存檔前呼叫 `validateFrontmatter(collection, frontmatter)` 用**同一份** schema 驗證。
- 結果：**「編輯器存檔驗證通過」== 「build 不會因 frontmatter 出錯」**，零漂移。改任何欄位只改這一支。
- 新增的共用可選欄位：`coverAlt`、`coverImageCredit`（封面替代文字 + 圖庫攝影師署名），加在全集合，皆 optional。

> ⚠️ 存檔 gate 是**硬擋**：新內容若缺該集合必填欄位（如 myths 的 `verdict`/`references`、videos 的 `youtubeId`），
> 會被擋下並標示欄位。這是刻意的——擋在前面總比 build 掛掉好。先用「進階欄位（YAML）」或表單補齊再存。

## 二、混合式表單（`SeoFields.svelte` + `seo-schema.ts`）

`SeoFields` 由**欄位描述子**驅動，跨 6 集合通用：

- `getCoreFields(collection)`：回該集合的核心 widget 欄位（`title`/長文摘要全寬在上；`tags`/日期/`author`/`category`/`source`/`draft`/`featured` 等進右欄）。
- `getCoverConfig(collection)`：回封面欄位 key（多數 `coverImage`；**news 用 `heroImage`**；myths 的 alt 用既有 `imageAlt`）。
- `handledKeys(collection)`：核心 + 封面 key；其餘 frontmatter 一律落到可折疊「進階欄位（YAML）」區即時解析。
- **`category`/`author` 維持自由文字**（本站無分類法、無 authors 集合）——不做下拉、不建集合。
- `tags` 旁有「從內文推薦標籤」按鈕 → `tags-suggest.ts` → worker `/tags`。

要給某集合多開/少開 widget 欄位，改 `seo-schema.ts` 的 `CORE_BY_COLLECTION` / `COVER_BY_COLLECTION` 即可，毋須動元件。

## 三、影像：封面 + 內文

共用 `ImagePicker.svelte`（四分頁）：

| 分頁 | 來源 | 行為 | 需要 |
|---|---|---|---|
| AI 生成 | OpenAI / Flux | `/generate-async` 拿 jobId → 每 3s 輪詢 `/generate-status` | worker `OPENAI_API_KEY` 或 `FAL_KEY` |
| AI 找圖庫 | Unsplash / Pexels | `/keywords`（依本文）+ `/stock`（搜尋、去重、署名） | worker `UNSPLASH_ACCESS_KEY` / `PEXELS_API_KEY` |
| 上傳 | 本機檔案 | 直接選檔 | 無 |
| 圖庫 | repo 既有圖 | `list-images.ts` 列 `public/{generated,covers,images}` | 已登入 |

落地規則（封面走 `CoverField`、內文走 `BodyEditor` 的工具列 ✦ 鈕）：

- **生成 / 上傳**：`image-compress.ts` 壓成 ≤1280 寬 WebP → 經 `addPending()` 登記為待提交，存檔時與 `.mdx` 打包成**單一 commit**（`git-commit.ts`，Git Data API）。當場用 blob URL 預覽，存檔時 `toStore()` 換回 `/images|/covers` 正式路徑。
- **圖庫照片（stock）**：存外部絕對 URL，**用標準 markdown 圖 `![攝影：…](url)` 插入內文**（攝影署名存進 `alt`）；封面署名走 `coverImageCredit`。不下載、不壓縮。
- **內文圖一律走標準 markdown 圖，不可注入原始 HTML `<figure>`**：TOAST WYSIWYG 無法 round-trip 原始 HTML——`setMarkdown` 灌入 `<figure><figcaption>` 會被重序列化拆成「未自閉 `<img>` + 裸文字」，造成兩個連動災情：(1) 圖在編輯器選完當下就消失（使用者回報「選圖沒出現」）；(2) 未自閉 `<img>` 讓 MDX 當 JSX 要求閉合標籤 → build 失敗、整站部署連續中斷。故 `onPick` 一律用 `editor.exec('addImage', …)` 插標準 markdown 圖；另在 `toStore()` 以 `selfCloseImg()` 把任何殘留 void `<img>` 正規化成自閉形式當防呆。曾因此讓 `observational-study-nutrition-research-trap.mdx` 連續 build fail。

### 內文圖庫圖的攝影署名（含可點連結）

不靠編輯器灌 HTML，改用「**存標準 markdown 圖 → build 時 rehype 轉 figure**」兩段式，避開 WYSIWYG 的 HTML round-trip 問題：

1. **存檔形式**：`BodyEditor.onPick` 選圖庫圖時，把攝影師名存進 `alt`、攝影師頁網址（worker `/stock` 回傳的 `creditUrl`，即 Unsplash `user.links.html` / Pexels `photographer_url`）記進 `creditMap`；`toStore()` 的 `applyCredits()` 以圖片 url 比對，重寫成 `![攝影師名](url "creditUrl")`（即把 creditUrl 放進 image title）。用 url 比對保底，TOAST 即使動了 alt/title 也能補回。
2. **前台呈現**：`src/utils/rehype-stock-figure.mjs`（掛在 `astro.config.mjs` 的 `markdown.rehypePlugins`，mdx 預設繼承）把「段落只含單一 `<img>`、且 title 是合法圖庫網址」的圖轉成 `<figure class="et-figure">` + `<figcaption>攝影：<a>名字</a></figcaption>`，樣式在 `global.css` 的 `.et-figure`。
3. **連結把關（確保不是幻想連結）**：rehype plugin 只接受 hostname 屬於 `unsplash.com` / `pexels.com`（含子網域）的 http(s) URL；其餘一律不轉、不產生連結。連結來源是圖庫 API 的真實攝影師頁，非 AI 編造。用 hast 結構化節點輸出（非 raw HTML 字串），MDX 會序列化成自閉 `<img />`，不會重蹈未自閉 build fail。測試見 `rehype-stock-figure.test.mjs`。

> 舊資料若只有 `<figure><figcaption>攝影：…</figcaption>` 而無 `creditUrl`（如早期手動修的 `observational-study-...mdx`），維持純文字署名不補連結——不編造不存在的連結。
- **既有 repo 圖**：直接設站內路徑。
- 封面落 `public/covers/`、內文圖落 `public/images/`；存檔只打包「內容實際引用到」的圖（過濾 re-roll 孤兒）。

### 保留生成圖（gen-session.ts）

每次生成都記在模組級 session。關閉編輯器前，若有「生成了但沒用到」的圖，跳出對話框問是否**歸檔到 `public/generated/`**（避免付費生成被丟）。勾選的會以單一 commit 存進圖庫供日後重用。

## 四、AI Worker（`workers/ai-suggest/`）

端點：`/config`、`/generate-async`、`/generate-status`、`/generate`（舊版同步）、`/tags`、`/keywords`、`/stock`、`/alt`、`/suggest`。全部先驗 GitHub token 對 repo 的 push 權。

- 生圖鐵律：`applyPeopleDirective()` 對所有生圖 prompt 強制「畫面若有人物一律台灣人」。
- 文字端點（tags/keywords/alt/suggest）用 Anthropic（`ANTHROPIC_MODEL`，預設 haiku）。
- `wrangler.toml` 需 KV（`GEN_JOBS`）+ Queue（`GEN_QUEUE` / `evidencetoday-gen`）；OpenAI 同步 API 靠 Queue consumer 背景生圖，Flux 走 fal 原生佇列。

### 部署（需帳號互動，用 `! npx wrangler …` 由本人執行）

1. `npx wrangler kv namespace create GEN_JOBS` → 把回傳 id 填回 `wrangler.toml` 的 `GEN_JOBS.id`
2. `npx wrangler queues create evidencetoday-gen`
3. secrets：`npx wrangler secret put ANTHROPIC_API_KEY`（必填）；選配 `OPENAI_API_KEY` / `FAL_KEY` / `UNSPLASH_ACCESS_KEY` / `PEXELS_API_KEY`
4. `npx wrangler deploy`（在 `workers/ai-suggest/`）
5. 內文「AI 潤飾/摘要」由 `EditorPanel.svelte` 的 `AI_ENABLED` 控制（**目前 `true`**，與標籤/alt/生圖/找圖一致開啟）；要一鍵關掉潤飾/摘要省錢就改回 `false`。生圖/找圖/標籤/alt 各在 ImagePicker/SeoFields/CoverField，不受此旗標影響。

> 缺某把 key 時，對應功能回可讀錯誤、其餘照常（如缺 FAL_KEY → Flux 502；缺 Unsplash/Pexels → 找圖回空）。

## 五、圖庫去重 + 前台封面呈現

- **封面值怎麼變成頁面上的圖（2026-12-05 起）**：所有卡片、詳情頁大圖、首頁精選、專題卡一律經 `src/utils/local-cover.ts` 的 `resolveCover(值, 'full'|'card')`——外連網址有本地副本（見六-F）就用本地 webp，本地 `/…` 須真的存在，其餘回 `undefined` 讓元件顯示品牌佔位。新元件要顯示封面也用它，不要再自己寫 `startsWith('http')` 判斷。
- **去重產生器**：`scripts/used-images.mjs`（接在 `package.json` 的 `prebuild`）掃全部 6 集合內容裡的 Unsplash/Pexels URL，產 `public/admin/used-images.json`（`{ids:[…]}`，已 gitignore，build 時重生）。`CoverField` 載入時 fetch 它當 `exclude` 傳給 worker `/stock`，避免推薦站上用過的圖。識別規則 `provider:id` 必須與 worker `stockImageId()` 一致；改其一要同步另一。
- **前台封面**：`coverAlt` 已接到 `ArticleCard` / `IngredientCard`（`<img alt>` fallback）與 `news/[slug]` hero（`alt`）；`coverImageCredit` 在 news hero 右下角以 `攝影：…` 浮層顯示（stock 圖授權署名）。articles/ingredients 詳情頁本站設計無大封面圖，故 credit 主要呈現在 news hero 與卡片縮圖 alt。

## 六、封面圖診斷與批次補圖（維運手法）

> 2026-06-17「選了圖卻沒上首頁」案例沉澱的 SOP，遇到「封面沒顯示 / 想批次補封面」直接照這走，別重新摸索。

### A. 先分清是「沒存到」還是「快取舊版」

1. **看線上實際 HTML，不要只信瀏覽器畫面**（瀏覽器/CDN 可能給舊版）：
   ```bash
   curl -s https://evidencetoday.news/articles/ -o /tmp/live.html
   grep -o '<div class="article-card__image article-card__image--fallback"' /tmp/live.html | wc -l   # 佔位圖張數
   grep -c "<photo-id>" /tmp/live.html   # 某封面 URL 是否在線上
   ```
2. **本機建置比對**：`pnpm exec astro build`（跳過 prebuild 的 youtube sync）→ 同樣 grep `dist/articles/index.html` 與 `dist/index.html`。本機有、線上沒有 = 純快取/尚未部署；本機也沒有 = 真的資料問題。
3. 注意：`本日有據` 在 logo/footer 也會出現，**只有 `article-card__image--fallback` 那個 `<div>` 才是真的佔位卡**（`ArticleCard.astro`；`MythCard` 無封面、不算）。
4. 哪些文章缺封面：`grep -rLE "^coverImage:" src/content/articles/` 列出沒有 `coverImage` 的檔。

### B. 封面「選了卻沒存到」的已知根因

- `SeoFields.svelte` 的 `date` 欄位曾因 js-yaml 把 `publishDate` 解析成 **Date 物件**而顯示空白，使用者一觸碰即寫回 `''` → `z.coerce.date('')` 驗證失敗 → **整筆 `save()` 中止、連封面一起沒 commit**。已用 `toDateInputValue()` 修掉（細節見 [editor-spine.md「常見陷阱」](./editor-spine.md)）。**任何新增的 `date` 型欄位都要走 `toDateInputValue()`**。
- 教訓：存檔是「全有全無」的單一 commit（`EditorPanel.save()`）。**任一必填欄位驗證失敗，封面圖就一起被丟**。排查封面沒上時，先確認 Zod gate 有沒有默默擋下。

### C. 本地封面路徑在 production build 全數判定「不存在」的根因（2026-07-18 修）

- `ArticleCard.astro`／`IngredientCard.astro`／`Article.astro` 的封面安全守衛，對本地 `/…` 路徑原本用
  `existsSync(new URL('../../../public${coverImage}', import.meta.url))` 判斷檔案是否存在。這段相對路徑
  數學是拿**元件原始 src 檔案的目錄深度**去推算 `public/` 在哪；`astro dev` 下每個元件各自是一個 Vite
  模組，`import.meta.url` 忠實反映原始 src 路徑，因此開發模式測不出問題。
- 但 **production build（`astro build`，`pnpm dev` 之外的路徑）會把元件打包進 Rollup chunk**，多個原本
  分散的 src 檔案合併後共用同一個 chunk 檔的 `import.meta.url`；元件原始目錄深度與 chunk 實際落點不再
  對應，`../../../public` 這類相對推算因而失準——**本地封面路徑因此全數被誤判為不存在，退回品牌灰底
  佔位卡**。外部 `http(s)` 網址不受影響（該分支不會走到 `existsSync`），這正是「近期外連圖網址的文章都
  正常、舊有本地 SVG 封面的成分解析全數空白」的真正原因，實測影響線上 27 篇成分解析（幾乎全部本地
  SVG 封面）＋當時新增卻漏填封面的 10 篇文章／成分解析。三處元件的相對層數也彼此不一致
  （`ArticleCard`/`IngredientCard` 用 `../../../`、`Article.astro` 用 `../../`），巧合下 `Article.astro`
  在此次事故當下仍矇對，但屬同一個脆弱寫法、遲早會因下次重構打包深度改變而跟著壞。
- **修法**：改用 `existsSync(join(process.cwd(), 'public', coverImage))`（`node:path` 的 `join`）。
  `astro build` 執行時的行程 cwd 恆為專案根目錄（本機 `pnpm build`、GitHub Actions checkout 後都是），
  不受 Rollup 怎麼打包、chunk 落在哪個虛擬路徑影響，dev/build 兩種環境一致可靠。**日後任何要用
  `existsSync` 判斷 `public/` 下檔案是否存在的地方，一律用 `process.cwd()` 為基準，不要用
  `import.meta.url` 做相對路徑推算。**
- 驗證方式：`pnpm build` 後用 python/node 腳本正確切開每張卡片（`grep -c` 對單行 minified HTML
  不可靠、只會數「有幾行含關鍵字」而非「出現幾次」），統計 `dist/articles/index.html` 與
  `dist/ingredients/index.html` 裡 `--fallback` 卡片數是否歸零；並對照 `curl` 抓正式站 HTML 走同一套
  統計，本機與正式站數字若不一致，代表本機建置環境（如 Windows 開發機）跟 CI 有落差，須以正式站
  `curl` 結果為準。

### D. 用 `gh` token 直接呼叫 `/stock` worker 批次補封面（headless）

不想一篇篇開前台編輯器時，可直接打 AI worker 的 `/stock`（與編輯器同一來源，回真實 Unsplash/Pexels）：

```bash
TOKEN=$(gh auth token)                         # worker 驗證此 token 對 repo 有 push 權
curl -s -X POST https://evidencetoday-ai-suggest.lightman-chang.workers.dev/stock \
  -H "authorization: Bearer $TOKEN" -H "content-type: application/json" \
  -d '{"keywords":"omega 3 fish oil capsule supplement"}'
# 回 photos[]：{ full, credit, creditUrl, provider, id }；full 即 coverImage 值
```

批次補圖流程（照 `CoverField` 的 stock 行為寫 frontmatter）：
1. 蒐集站上已用過的圖 id（避免重複）：`grep -rhE "^coverImage:" src/content/ | grep -oE "photo-[0-9]+-[a-z0-9]+|photos/[0-9]+" | sort -u`。
2. 每篇用主題關鍵字打 `/stock`，挑**第一張非重複的 unsplash**（站上慣例多用 unsplash URL）。
3. **逐張看圖再寫 alt**：下載 `full` 的 `w=400` 版用 Read 工具看，寫準確的繁中 `coverAlt`（無障礙＋符合站上慣例）。
4. **存檔前 HEAD 驗證每個 URL 回 200**（`ArticleCard` 對 https URL 不檢查存在性，404 會變破圖、比佔位圖更糟）。
5. 寫進 frontmatter 三欄：`coverAlt` / `coverImage`(=full) / `coverImageCredit`(=credit)。`pnpm build` 後確認佔位圖歸零。
6. 尊重「有選的用選的圖」：**已有 `coverImage` 的文章不要覆蓋**；只補真的空的。若 rebase 撞到使用者前台剛存的封面，保留對方（theirs）。

#### 已封裝成指令：`pnpm covers:backfill`（2026-08-05）

上面六步已固定在 `scripts/backfill-covers.mjs`，不必每次重打 curl：

```bash
pnpm covers:backfill --dry                    # 只查詢與 HEAD 驗證，不寫檔（先跑這個）
pnpm covers:backfill                          # 實際寫入 coverImage / coverImageCredit（預設 articles）
pnpm covers:backfill --dir ingredients        # 改跑成分解析頁
pnpm covers:backfill --only slug-a,slug-b     # 限定文章
```

四個刻意的設計決定，改之前先看懂：

- **`coverAlt` 不自動產生。**playbook 第 3 步要求「逐張看圖再寫 alt」，機器沒看過圖就寫 alt 等於編造無障礙描述。腳本改為在結尾印出待補清單，由人或具視覺能力的 session 補。
- **HEAD 驗不過就跳過、不寫入。**`ArticleCard` 對 https URL 不做存在性檢查，404 會變破圖，比佔位卡更糟。
- **英文關鍵字覆寫表 `KEYWORD_HINTS`。**Unsplash／Pexels 索引是英文，直接餵中文 `tags` 幾乎回空（2026-08-05 實測）。新增文章要補封面時，先在這張表加一行英文關鍵字；沒對應到的會退回中文 tags 並印警告，不會亂猜。
- **`--dir` 只開放 articles / ingredients（2026-08-17 加）。**myths 與 news **刻意不配封面**，不是漏掉：2026-08-07 曾替 74 篇闢謠自動配圖、結果全數不相干（見 `pitfalls.md`），事後移除。各頁型插入錨點不同（articles 用 `readingTime`、ingredients 用 `featured`），寫在 `DIRS` 表裡，新增頁型要一併給錨點。

#### HEAD 200 不等於「這張圖能用」（2026-08-17）

腳本的 HEAD 驗證只證明**網址活著**，不證明**內容對**。2026-08-17 這批 20 張逐張看過，有 4 張非換不可，而它們全部通過了 HEAD 驗證：

| slug | 關鍵字 | 實際拿到的圖 |
|---|---|---|
| `vertigo-bppv-guide` | dizzy woman holding head **sitting on bed** | 裸背女性坐在床上的藝術攝影——醫療站不能用 |
| `chronic-urticaria-guide` | person **scratching** arm skin itch | 嬰兒的手伸向黑板（scratch 被當成「刮痕」） |
| `thyroid-nodule-guide` | doctor **neck ultrasound** examination | 螢幕上是產科胎兒超音波，不是甲狀腺 |
| `maca` | **maca root powder** wooden spoon | 亮黃橘色的薑黃粉（瑪卡粉是米褐色） |

歸納出的選詞教訓：

- **避開會被誤讀成別的意思的詞**：`scratching`（搔癢／刮痕）、`bed`（臥室情境易帶到人像攝影）。
- **不要用成分名當搜圖關鍵字**：圖庫幾乎沒有正確標註的單一成分粉末，拿到的多半是外觀相近的別種粉。改搜「這個成分的食物來源」或「產地作物場景」。
- **器材類要指定操作情境**（`ultrasound scan probe ... sonographer`）而非只給部位，否則會拿到最常見的產科影像。

所以流程是「HEAD 驗過 → **人看過** → 才寫 `coverAlt`」，看圖那一步同時就把不能用的圖攔下來了，這也是 `coverAlt` 不自動產生的附帶價值。

⚠️ **Claude Code on the web 的沙箱跑不動這支**：環境的 network egress allowlist 預設擋掉 `*.workers.dev` 與 `images.unsplash.com`，實測 proxy 回 `403 connect_rejected`（`curl -sS "$HTTPS_PROXY/__agentproxy/status"` 可看到 `recentRelayFailures`）。2026-08-06 再測，`api.unsplash.com`／`images.pexels.com`／`upload.wikimedia.org` 也一律回 `000`——**不是只有那兩個網域，是整類圖庫來源都被擋**，換圖庫繞不過去。要在遠端 session 補封面，得先把網域加進環境的網路白名單；否則改在主機或前台編輯器做。

#### 待補（2026-08-06）

6 篇 2026-08-23～08-28 的排程稿還沒有封面，`KEYWORD_HINTS` 已全部補好對應英文關鍵字，選圖邏輯也已在沙箱驗過（正確辨識 6 篇、排除 264 張站上已用圖），**只差對外網路**。在主機跑一行即可收尾：

```bash
GITHUB_TOKEN=$(gh auth token) pnpm covers:backfill --dry   # 先看 6 篇各挑到什麼
GITHUB_TOKEN=$(gh auth token) pnpm covers:backfill         # 寫入後補 coverAlt 再 commit
```

清單：`japan-drugstore-medicine-bring-back-taiwan`、`cbd-products-bring-back-taiwan-legal-risk`、`thailand-sleep-gummies-bring-back-taiwan`、`aspirin-fish-oil-together-bleeding-risk`、`levothyroxine-calcium-iron-spacing-hours`、`probiotics-with-antibiotics-spacing`。寫入後別忘了逐張看圖補 `coverAlt`（腳本刻意不寫）。

### E. 部署行為：`cancelled` ≠ 失敗

GitHub Pages 部署有 concurrency group，**同時只跑一個**。連續 push（例如使用者在前台連存幾次）會讓新部署**取消**還在跑的舊部署 → `gh run list` 看到一排 `cancelled` 是正常的，不是 build fail。只要最新 commit 是目標的祖先，**等最後一筆 `success` 即全部上線**；停止 push 約 5–6 分鐘（含 Pagefind 索引＋連結檢查）會自然完成。等待用 `until gh run list --workflow "Deploy to GitHub Pages" --limit 1 | grep -q completed; do sleep 20; done`。

### E. `scripts/make-cover.mjs`：產生本地 webp 封面（2026-09-12 新增）

`backfill-covers.mjs` 寫的是**外連圖庫網址**；本節這支寫的是**本地檔**，兩者用途不同，不要互相取代。

```bash
GITHUB_TOKEN=$(gh auth token) node scripts/make-cover.mjs <slug> "<英文搜圖關鍵字>"
GITHUB_TOKEN=$(gh auth token) node scripts/make-cover.mjs --batch <json>   # [{slug, keyword}, ...]
```

流程：打 `/stock` worker 取圖 → `sharp` 裁成 **1280×720** → 轉 webp（品質從 82 往下調到落進 ≤170KB）
→ 存成 `public/covers/<slug>.webp`。frontmatter 寫 `coverImage: "/covers/<slug>.webp"`。

**為什麼要本地檔而不是外連**：
1. `check-spec.mjs` 對 `/` 開頭的路徑會 `existsSync` 驗檔案真的存在；外連網址它只驗格式，
   哪天圖床失效變破圖不會有任何檢查發現。
2. 外連圖床曾整批回 403，一旦被擋前台就是一排破圖。
3. 業主 2026-09-12 指示一律本地 webp。

**內建的兩道防線**：
- **站上已用過的圖 id 去重**（掃全部 collection 的 `photo-xxx` / `photos/123`）。
- **攝影者黑名單 `BLOCKED_CREDITS`**：圖庫上有品牌自己上傳的產品照，選到等於在頁面放業配，
  違反硬規則 9。2026-09-05 與 09-12 兩次都選到同一個保健品牌——**換了不同張圖，所以 id 去重擋不住**，
  才改成比對攝影者名稱。日後再遇到同類型就往那個陣列加。
  **同一條線上還有醫療機構**：診所、醫院、戒癮中心上傳的圖是它們自己的行銷素材，
  放上去等於把本站做成診所頁，一樣踩硬規則 9（2026-09-13 選到 Diamond Rehab Thailand，
  已補上 `rehab` / `clinic` / `hospital` / `medical center` 的比對）。

**⚠️ 這支腳本不寫 `coverAlt`，也不該寫。** 機器沒看過圖就寫 alt 等於編造無障礙描述。
實測價值：2026-09-12 那批 10 張圖選了三輪才全對，中途出現過**五金賣場**（要的是超市貨架）、
**餐廳擺盤**（要的是鐵劑）、**露出品牌壓紋的巧克力**、**化妝品調配**（要的是食用油）。
**這些全部通過 HTTP 驗證，光看網址一個都看不出來**——所以規矩是逐張看過再寫 alt。

2026-09-13 那批再次驗證同一件事，而且錯法是新的：搜「pharmacy shelf vitamin bottles」
拿到**法國芳療店貨架**（€ 價標、法文告示，圖上還是某個品牌的整排產品），
搜「suitcase packing travel medication」拿到的行李平舖裡**一件藥品都沒有**，
另一張則是**嚴重失焦**的藥板特寫。關鍵字愈抽象愈容易歪，
改成具體物件（`vitamin capsules spilling from bottle`、`weekly pill organizer box`）後一次就對。

### F. 外連封面的本地副本：`scripts/localize-covers.mjs`（2026-12-05 新增）

舊稿（以及 `backfill-covers.mjs`、新聞自動化寫進去的）封面是**外連圖庫網址**。這支把它們下載成本地 webp，
**不換圖、不改 frontmatter**：

```bash
node scripts/localize-covers.mjs                  # 掃 articles／ingredients 的 coverImage、news 的 heroImage／thumbnail
node scripts/localize-covers.mjs --concurrency 1  # Wikimedia 回 429（太頻繁）時逐張慢慢補；已完成的自動跳過
```

- 每個網址產兩個檔，檔名是**網址雜湊**（規則在 `src/utils/ext-cover.mjs`）：`public/covers/ext/<key>.webp`
  （內頁大圖，最寬 1280、不放大）與 `<key>-card.webp`（卡片小圖 720 寬；原圖不到 720 寬就不產，卡片用大圖）。只縮不裁，畫面跟原圖一樣。
- 建置時 `src/utils/local-cover.ts` 的 `resolveCover()` 依網址找本地檔：有就用本地（卡片用小圖），沒有就照舊外連，不會破圖。
- **為什麼不直接把 frontmatter 改成本地路徑**：圖庫去重（`used-images.mjs`、`make-cover.mjs` 的 usedIds）靠網址裡的
  photo id，改掉就會把用過的圖再推薦一次；署名與換圖流程也都不用動。換圖＝網址變了＝雜湊對不到舊檔、自動退回外連，不會顯示錯圖。
- Wikimedia 原始檔網址（不在 `/thumb/` 底下）改抓官方 1280 寬縮圖（同一張照片），原始檔動輒數 MB、連續抓會被回 429。
- 新寫進外連網址的稿子，要再跑一次這支才會有本地副本（沒跑也不會壞，只是那幾篇照舊外連）。
- 社群分享圖與結構化資料（OG、JSON-LD `image`）仍用原始網址（`schemaImageUrl()` 需要圖庫的高解析參數）。

## 七、AI 生成編輯插畫（2026-11-28 起，主編核准）

用在：闢謠封面、抽象成分（DHEA、TUDCA、SAMe 這類圖庫只能配「一罐膠囊」的）、Podcast 單集封面。具體場景（機場、藥局、市場、食物）的文章封面仍用圖庫照片。

**分工（主編 2026-11-29 定案）**：

| 頁型 | 圖的風格 | 為什麼 |
|---|---|---|
| 闢謠、抽象成分、Podcast | 扁平編輯插畫（本節） | 查核網站用以假亂真的寫實 AI 圖會傷公信力、容易被截圖當「證據」；插畫一看就是示意 |
| 文章 | **盡可能真實**：圖庫真實照片優先；圖庫找不到合題的，才用寫實風格的 AI 照片 | 文章講具體場景，讀者期待真實感 |

文章若用寫實 AI 照片：只拍靜物與場景，不出現可辨識的人臉、不出現醫療操作、不出現像真實品牌的包裝。

**工具**：本機 Codex CLI（`C:Tools
odejscodex`，帳號有每日用量上限，碰到「usage limit」就停，隔天再補）。一次生成一張：

```bash
codex exec --skip-git-repo-check -s workspace-write -o last.txt "Use your image generation tool to create ONE image and save it in the current directory as <slug>.png, landscape 16:9. <STYLE> Subject: <這篇說法涉及的物品或情境>. After saving, reply with only the file name and pixel size." < /dev/null
```

在迴圈裡跑時一定要加 `< /dev/null`，否則 codex 會把迴圈的輸入讀掉，只跑一張就停。Podcast 用 `square 1:1`。

**固定畫風（STYLE）**：calm flat editorial illustration with soft paper grain, limited palette of deep teal (#0f5a5f), warm paper cream (#f3efe6), navy (#1e2a3a) and a small accent of coral (#d0573c). No text, no letters, no numbers, no logos, no brand packaging, no people, no faces, nothing gory or frightening.

**畫情境，不畫結論**：木耳那篇畫「泡在水裡的木耳＋計時器」，不畫中毒的人。不畫可辨識的品牌包裝、看起來像真藥的特定藥丸、醫療恐懼畫面。

**落地**：
1. 每張逐張看過（文字、人臉、怪手、品牌、與主題不符就丟掉重生，不湊數）
2. 用 sharp 壓成 WebP（長邊 1280、品質 82，約 30–75 KB），存 `public/images/ai/<slug>.webp`
3. frontmatter 填 `coverImage`、`coverAlt`（看過圖才寫，以「插畫：」開頭描述畫面，不寫結論）、`coverImageCredit: "本日有據 AI 生成插圖"`
4. 成分頁原本有圖庫封面的，換成插畫時一併換掉 `coverImageCredit`

## 驗證清單

- `pnpm test`（含 `content.schemas.test.ts`、`git-commit`/`image-compress`/`tags-suggest`、worker `index.test.ts`）全綠。
- `pnpm build` 零錯誤（單一真相 schema + 6 集合掛載 EditButton + 影像元件編譯）。
- 本機注入 token：六種內容頁右下角浮出「編輯」→ 開面板 → 封面選擇器四分頁可用、進階 YAML 可改、填壞必填 → 存檔被 Zod gate 擋下。

## 沒有封面圖現在會擋 build（2026-08-23）

`pnpm check:spec` 已納入封面圖檢查：**articles／ingredients 要 `coverImage`、news 要 `heroImage`**，
新增檔缺就擋，既有檔出 WARN。`myths` 明確豁免——2026-08-07 查出 74/76 篇指向同兩張 radar SVG
後整批移除，它沒有封面是設計不是缺漏。

**這條規則為什麼是現在才加**：`docs/reminders.md` 記著「必填但不檢查正確性，比沒有要求更糟」
（當初正是那 74 篇填了不相干的圖）。那個逃生口後來被 `check-boilerplate` 堵住了——
`coverImage` / `heroImage` 不在它的 `FIELD_ALLOW` 裡，同一張圖被 ≥5 篇共用會被抓出來。
有了那道，這道才不會逼出「隨便填一張過關」。

**它擋的是什麼情況**：cron 產線的 prompt 本來就有配圖鐵則（`ops/draft-cron.sh` 的
`COMMON_RULES_PAGE` ②），但在互動 session 裡手動批次補排程的稿子不走那條路。
2026-08-23 業主發現趨勢新聞與幾篇文章沒圖，追出來是三批手動批次稿（08-04 成分解析 9 篇、
08-05 文章 6 篇、08-17 趨勢新聞 10 篇）跳過了配圖，而當時沒有任何 gate 檢查封面圖，
於是一路過 build、過 CI、上線。**規則寫在 prompt 裡只約束得了走那個 prompt 的人。**

**本地路徑也會被驗**：`Article.astro` 對不存在的本地封面路徑是靜默不渲染的——
frontmatter 看起來有圖、前台是空的。gate 對 `/` 開頭的值會檢查 `public/` 底下檔案是否真的存在。

**補圖只能在連得到圖庫的環境做**：CCR 遠端 session 對 `images.unsplash.com` /
`images.pexels.com` 一律連不通（實測回 000）。要補請在本機或 GitHub Actions runner 上跑。

## 八、文章寫實 AI 照片與人像（沿用 agent.writer 的做法，2026-11-29）

文章配圖**真實照片優先**（圖庫實拍，`make-cover.mjs`），AI 生圖是最後手段。已上線的既有照片不更動（主編 2026-11-29 裁示），只用在新稿或缺圖。
做法完全沿用 agent.writer 生圖管線（權威文件在 appi-news 主機的 `agent.writer/docs/ops/images.md`〈擬真照專職 prompt 寫手〉〈同一篇同一角色不換臉〉）。2026-11-29 已把 writer 的程式**原樣**搬進本 repo：

| 檔案 | 作用 |
|---|---|
| `scripts/lib/images/casting.ts` | 文字角色名單（CAST）、場景名單（SCENES）、圖庫臉角色（`lib-<id>`）、「最久沒用優先」輪替 |
| `scripts/lib/images/face-library.ts` ＋ `face-library.json` | 臉部圖庫目錄（只有 id／類別／髮長）、選到才下載單張到 `budget/_images/face-lib/` |
| `scripts/lib/images/cast-session.ts` | 一篇一張卡司表＋參考臉（`budget/cast/<slug>/`），同篇不換臉 |
| `scripts/lib/images/photo-prompt.ts` | prompt 寫手展開＋技術段／硬條款／避免段機械組裝 |
| `scripts/lib/images/codex-image.ts`、`generate.ts` | codex 內建 image_gen（`-i` 附參考臉），用 thread_id 撈圖 |
| `scripts/lib/images/visual-check.ts` | 擬真自檢＋同臉檢查，不過就帶原因重生一次 |
| `scripts/lib/images/optimize.ts` | 就地壓縮 |
| `scripts/lib/{paths,mutex,codex-runner,cover-fit}.ts`、`images/{claude-cli,usage,orient}.ts` | writer 沒附的依賴，本站自寫的對應實作（文字與看圖模型都走 `codex exec`） |

用法（先確認圖庫實拍找不到才用；已有封面不覆蓋）：

```bash
npx tsx scripts/make-ai-portrait-cover.ts <slug> --brief "<英文拍攝需求>" --alt "<中文畫面描述>" [--caption "<圖說>"]
npx tsx scripts/face-library-sync.ts   # 圖庫站方增刪圖片時重抓目錄
```

`budget/`（選角輪替紀錄、圖庫臉快取、卡司表）不進版控，見 `.gitignore`。規則摘要：

- **工具**：Codex 內建 image_gen，3:2 橫幅（約 1536x1024），比例寫在 prompt 裡
- **先展開 prompt**：把一兩句 brief 展開成細緻攝影描述（Subject／Wardrobe／Props & setting／Pose & composition），每個表情、動作、道具都要服務這張圖的圖說；展開不到約 100 個英文字就重寫
- **固定技術段**（原文照抄）：`Photorealistic, ultra-realistic RAW photo, 8K Ultra HD, HDR, premium lifestyle editorial photography, cinematic photography. Landscape orientation, 3:2 aspect ratio (e.g. 1536x1024). Shot on a full-frame professional mirrorless camera (Sony Alpha A1 class) with a fast prime lens, natural daylight, shallow depth of field, creamy bokeh, global illumination, Kodak Portra 400 style color grading. Natural skin texture with visible pores, realistic hair strands, award-winning photography, masterpiece, best quality.`
- **人物硬條款（只在畫面真的要有人時加）**：人物為東亞（台灣）、穿著得體端莊、場景看起來是台灣、圖內完全沒有文字／標誌／浮水印。**不要無條件加「所有人都要是東亞人」**：模型會在靜物或俯拍裡硬塞人。沒人的畫面寫 NO people；中性畫面寫「不要加入 brief 沒要求的人」
- **避免段**（原文照抄）：`Avoid: low quality, blurry, noise, over-processed plastic skin, over-smoothed skin, bad anatomy, wrong body proportions, extra or missing fingers, deformed hands, malformed face, cross-eyed or asymmetrical eyes, bad teeth, duplicate person, mutated limbs, floating objects, overexposed, underexposed, watermark, text, logo, frame, cropped subject, AI artifacts, unnatural pose, unrealistic lighting, the generic hand-on-chin pensive pose, floor-to-ceiling window with city skyline as a default backdrop.`
- **選角與同臉**：人物從固定角色名單挑（每人有中文說明＋英文外貌描述），每個看得到臉的人都要登記；同一篇的第二張以後，用 `codex -i` 附上第一張有他的圖當參考臉，生完檢查是不是同一人，不像就帶原因重生
- **臉部圖庫**：可用 CC0 的「AIモデル顔データベース」（https://ai-portrait-gallery.pages.dev/），選到才下載那一張；**原圖不可放進 repo、不可放公開網址、不可整批抓**
- **禁止**：手托下巴的預設姿勢、落地窗加城市天際線的預設背景、每人都同一型雜誌臉、圖內任何文字（中文字模型常畫錯）
- **放圖**：只填 `coverImage` 與 `coverAlt`（alt 寫畫面實際內容）

## 九、頁首插畫（2026-12-22）

專題、清單、關於頁的插畫不走 frontmatter：把 WebP 放進 `public/images/ai/ui/`，`src/utils/page-art.ts` 看到檔案就自動顯示，沒有檔案時版面照常、不留空框。

| 檔名 | 出現位置 |
|---|---|
| `topic-<slug>.webp`（16:9） | `/topics/` 卡片、專題頁首、首頁專題卡 |
| `about.webp`（16:9） | `/about` 頁首 |
| `about-step-1..4.webp`（4:3，四張齊了才顯示） | `/about`「我們如何處理健康資訊」 |

畫風照第七節 STYLE，逐張看過才放。這些圖是裝飾，alt 為空字串。
