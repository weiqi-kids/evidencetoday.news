// 把外連封面（Unsplash / Pexels / Wikimedia 等）下載成本地 webp，放進 public/covers/ext/。
//
// 為什麼：舊稿封面直接連圖庫原圖，列表卡片也載 1080 寬 JPG（手機列表頁多下載 0.4–1.1MB），
// 外部圖床哪天擋外連就整排破圖。業主 2026-09-12 已定「一律本地 webp」，新稿走 make-cover.mjs，
// 這支補舊稿。
//
// 規則：
// - **不換圖、不改 frontmatter**：同一個網址原樣下載後只縮尺寸、轉格式，不裁切。frontmatter 的
//   圖庫網址保留（圖庫去重靠它）、署名不動。建置時 src/utils/local-cover.ts 依網址雜湊找本地檔。
// - 每張產兩個檔：<key>.webp（內頁大圖，最寬 1280、不放大）、<key>-card.webp（卡片小圖 720 寬；
//   原圖不到 720 寬就不產小圖，卡片直接用大圖）。
// - 已存在就跳過，可重跑；下載失敗的列出來，該篇照舊外連，不擋建置。
//
// 用法：node scripts/localize-covers.mjs            # 全部
//       node scripts/localize-covers.mjs --limit 5  # 先試幾張
//       node scripts/localize-covers.mjs --concurrency 1  # 被圖床限流（429）時逐張慢慢補
import { readdirSync, readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { extCoverPaths, isExternalUrl, CARD_WIDTH, FULL_MAX_WIDTH, EXT_COVER_DIR } from '../src/utils/ext-cover.mjs';

// 哪些集合的哪些欄位是「封面」（news 用 heroImage，卡片另可能用 thumbnail）。
const FIELDS = {
  articles: ['coverImage'],
  ingredients: ['coverImage'],
  news: ['heroImage', 'thumbnail'],
};
// 同時下載數；Wikimedia 會對連續請求回 429，遇到時用 --concurrency 1 重跑剩下的（已完成的會跳過）。
const concIdx = process.argv.indexOf('--concurrency');
const CONCURRENCY = concIdx > 0 ? Number(process.argv[concIdx + 1]) : 6;
const TIMEOUT_MS = 30_000;

const limitIdx = process.argv.indexOf('--limit');
const LIMIT = limitIdx > 0 ? Number(process.argv[limitIdx + 1]) : Infinity;

/** 從 frontmatter 抓指定欄位的外連網址（只看第一個 --- 區塊）。 */
export function coverUrlsFromFrontmatter(text, fields) {
  const fm = text.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!fm) return [];
  const out = [];
  for (const line of fm[1].split(/\r?\n/)) {
    const m = line.match(/^(\w+):\s*["']?(https?:\/\/[^"'\s]+)["']?\s*$/);
    if (m && fields.includes(m[1]) && isExternalUrl(m[2])) out.push(m[2]);
  }
  return out;
}

function collectUrls() {
  const urls = new Set();
  for (const [col, fields] of Object.entries(FIELDS)) {
    const dir = join('src/content', col);
    for (const f of readdirSync(dir)) {
      if (!/\.mdx?$/.test(f)) continue;
      for (const u of coverUrlsFromFrontmatter(readFileSync(join(dir, f), 'utf8'), fields)) urls.add(u.trim());
    }
  }
  return [...urls];
}

/**
 * Wikimedia 原始檔網址（不是 /thumb/）→ 官方 1280 寬縮圖網址。同一張照片，只是 Wikimedia 先縮好；
 * 原始檔常是好幾 MB，連續抓很容易被回 429。其他網址回 null。
 */
export function wikimediaThumbUrl(url) {
  const m = url.match(/^https:\/\/upload\.wikimedia\.org\/wikipedia\/commons\/(\w)\/(\w\w)\/([^/?#]+)$/);
  if (!m) return null;
  return `https://upload.wikimedia.org/wikipedia/commons/thumb/${m[1]}/${m[2]}/${m[3]}/${FULL_MAX_WIDTH}px-${m[3]}`;
}

async function download(url) {
  const thumb = wikimediaThumbUrl(url);
  if (thumb) {
    try {
      return await fetchImage(thumb);
    } catch {
      // 原圖比 1280 窄時 Wikimedia 不給放大版縮圖，退回抓原檔
    }
  }
  return fetchImage(url);
}

async function fetchImage(url) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    // Wikimedia 會擋沒有 User-Agent 的請求；用通用名稱即可。
    const r = await fetch(url, { signal: ctrl.signal, headers: { 'user-agent': 'cover-localizer/1.0 (static site build)' } });
    if (!r.ok) {
      const err = new Error(`HTTP ${r.status}`);
      err.status = r.status;
      throw err;
    }
    const type = r.headers.get('content-type') || '';
    if (!type.startsWith('image/')) throw new Error(`不是圖片（${type || '無 content-type'}）`);
    return Buffer.from(await r.arrayBuffer());
  } finally {
    clearTimeout(t);
  }
}

async function localize(url) {
  const { full, card } = extCoverPaths(url);
  const fullPath = join('public', full);
  const cardPath = join('public', card);
  if (existsSync(fullPath)) return { status: 'skip' };
  let buf;
  for (let attempt = 1; ; attempt++) {
    try {
      buf = await download(url);
      break;
    } catch (e) {
      // 429（太頻繁）多等幾輪、等久一點；其他錯誤試 3 次。
      if (attempt >= (e.status === 429 ? 5 : 3)) throw e;
      await new Promise((res) => setTimeout(res, (e.status === 429 ? 8000 : 1500) * attempt));
    }
  }
  // rotate()：依 EXIF 方向轉正；只縮不裁，畫面與原圖一致。
  const fullBuf = await sharp(buf).rotate().resize({ width: FULL_MAX_WIDTH, withoutEnlargement: true }).webp({ quality: 75 }).toBuffer();
  // 原圖本來就不比卡片寬：不另存小圖（會跟大圖一模一樣），建置時卡片自動退用大圖。
  const { width } = await sharp(fullBuf).metadata();
  let cardBytes = 0;
  if (width > CARD_WIDTH) {
    const cardBuf = await sharp(buf).rotate().resize({ width: CARD_WIDTH }).webp({ quality: 72 }).toBuffer();
    writeFileSync(cardPath, cardBuf);
    cardBytes = cardBuf.length;
  }
  // 大圖最後寫：「大圖存在」就代表這張已處理完（重跑時據此跳過）。
  writeFileSync(fullPath, fullBuf);
  return { status: 'done', bytes: fullBuf.length + cardBytes };
}

async function main() {
  mkdirSync(join('public', EXT_COVER_DIR), { recursive: true });
  const urls = collectUrls().slice(0, LIMIT);
  console.log(`[localize-covers] ${urls.length} 個外連封面網址`);
  let done = 0, skip = 0, bytes = 0;
  const failed = [];
  let next = 0;
  async function worker() {
    while (next < urls.length) {
      const url = urls[next++];
      try {
        const r = await localize(url);
        if (r.status === 'skip') skip++;
        else {
          done++;
          bytes += r.bytes;
        }
      } catch (e) {
        failed.push(`${url}  ← ${e.message}`);
      }
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  console.log(`[localize-covers] 新增 ${done} 張（${(bytes / 1024 / 1024).toFixed(1)}MB）、已存在略過 ${skip}、失敗 ${failed.length}`);
  if (failed.length) console.log('失敗清單（該篇照舊外連，不影響建置）：\n' + failed.join('\n'));
}

// 直接執行才跑；被測試 import 時不跑（Windows 路徑含中文會被 URL 編碼，所以比對檔案路徑而非 URL）。
if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  await main();
}
