#!/usr/bin/env tsx
/**
 * face-library-sync.ts —— 重抓 AI 臉部圖庫的目錄（只抓 id／類別／髮長，不抓圖）。
 *
 * 圖庫站方新增或下架圖片時跑一次；圖片本身是選角選到才各自下載（見 lib/images/face-library.ts）。
 *
 * Usage:
 *   npx tsx scripts/face-library-sync.ts            # 抓目錄並寫回 scripts/lib/images/face-library.json
 *   npx tsx scripts/face-library-sync.ts --dry-run  # 只印數量
 *
 * 注意（writer 2026-11-29）：第一次建置時 face-library.json 還不存在，casting.ts 載入時會
 * readFileSync 失敗；先手動放一份 {"source":"https://ai-portrait-gallery.pages.dev","fetchedAt":"","items":[]} 再跑 sync。
 */
import fs from 'node:fs/promises';
import {
  CATALOG_PATH, FACE_LIBRARY_BASE, FACE_LIBRARY_UA, parseGalleryJs, type FaceCatalog,
} from './lib/images/face-library.js';

async function main() {
  const dryRun = process.argv.includes('--dry-run');
  const res = await fetch(`${FACE_LIBRARY_BASE}/data/images.js`, { headers: { 'User-Agent': FACE_LIBRARY_UA } });
  if (!res.ok) throw new Error(`目錄下載失敗：HTTP ${res.status}`);
  const items = parseGalleryJs(await res.text());
  if (items.length === 0) throw new Error('目錄解析出 0 張，不覆寫既有目錄');

  const count = (s: string) => items.filter(i => i.section === s).length;
  console.log(`圖庫目錄：${items.length} 張（正面照 ${count('face')}、生活照 ${count('styling')}）`);
  if (dryRun) return;

  const catalog: FaceCatalog = { source: FACE_LIBRARY_BASE, fetchedAt: new Date().toISOString(), items };
  await fs.writeFile(CATALOG_PATH, JSON.stringify(catalog, null, 0).replace(/\},\{/g, '},\n{') + '\n');
  console.log(`已寫入 ${CATALOG_PATH}`);
}

main().catch(e => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
