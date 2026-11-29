/**
 * face-library.ts —— 外部 AI 臉部圖庫（あぎ「AIモデル顔データベース」）的目錄與本機快取。
 *
 * 為什麼存在（2026-11-17 站主：「1,500 張是不是都能納進來，讓我們的人物更豐富」）：
 * 擬真照的人物原本只有 casting.ts 那三十幾位**文字描述**的角色，生圖模型照文字畫，
 * 同一個角色每張圖長得都不一樣。這個圖庫每張都是一張固定的臉，生圖時把照片附上去，
 * 模型就會畫出同一個人。
 *
 * - 來源：https://ai-portrait-gallery.pages.dev/ ，全部是 AI 生成的虛構人物，CC0 1.0。
 *   站方的請求是**不要把原圖再散布**，所以照片只放在 budget/（不進版控、不在公開網址），
 *   而且只在某張臉真的被選上時才下載那一張，不整批抓。
 * - 組成：全部是二十幾歲的年輕女性（正面照與生活照兩類）。其他年齡、性別的角色仍用
 *   casting.ts 的文字角色。
 * - 目錄是 face-library.json（只有 id／類別／髮長，不含圖）。站方新增圖片時跑
 *   `npx tsx scripts/face-library-sync.ts` 重抓目錄。
 */
import fs from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { getProjectRoot } from '../paths.js';

export const FACE_LIBRARY_BASE = 'https://ai-portrait-gallery.pages.dev';
/** 站方擋預設的 Python UA；用中性的程式名稱即可 */
export const FACE_LIBRARY_UA = 'agent-writer/1.0';

export type FaceSection = 'face' | 'styling';
export type HairLength = 'short' | 'medium' | 'semilong' | 'long';

export interface FaceEntry {
  id: string;
  /** face＝正面肩上照；styling＝生活感半身照 */
  section: FaceSection;
  hair: HairLength;
}

export interface FaceCatalog {
  source: string;
  fetchedAt: string;
  items: FaceEntry[];
}

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const CATALOG_PATH = path.join(HERE, 'face-library.json');

let catalogCache: FaceCatalog | null = null;
/** 讀目錄（同步讀一次後快取；目錄檔隨 repo 走，讀不到就是壞了，直接丟錯） */
export function faceCatalog(): FaceCatalog {
  if (!catalogCache) catalogCache = JSON.parse(readFileSync(CATALOG_PATH, 'utf-8')) as FaceCatalog;
  return catalogCache;
}

export const HAIR_ZH: Record<HairLength, string> = {
  short: '短髮（下巴到肩上）',
  medium: '及肩中長髮',
  semilong: '過肩半長髮',
  long: '長髮',
};
export const HAIR_EN: Record<HairLength, string> = {
  short: 'chin-to-shoulder-length short hair',
  medium: 'shoulder-length medium hair',
  semilong: 'below-shoulder semi-long hair',
  long: 'long hair',
};

/** 站方 images.js 的髮長標籤 → 本地代碼 */
export const HAIR_FROM_JA: Record<string, HairLength> = {
  'ショート': 'short',
  'ミディアム': 'medium',
  'セミロング': 'semilong',
  'ロング': 'long',
};

/** 解析站方的 data/images.js（`window.GALLERY_IMAGES = [...]`）成目錄項目 */
export function parseGalleryJs(js: string): FaceEntry[] {
  const start = js.indexOf('[');
  const end = js.lastIndexOf(']');
  if (start < 0 || end < start) throw new Error('images.js 格式不符：找不到陣列');
  const raw = JSON.parse(js.slice(start, end + 1)) as Array<{ id?: string; section?: string; hair?: string }>;
  const out: FaceEntry[] = [];
  const seen = new Set<string>();
  for (const r of raw) {
    if (!r.id || !/^[0-9a-f]{6,}$/i.test(r.id) || seen.has(r.id)) continue;
    if (r.section !== 'face' && r.section !== 'styling') continue;
    const hair = HAIR_FROM_JA[r.hair ?? ''];
    if (!hair) continue;
    seen.add(r.id);
    out.push({ id: r.id, section: r.section, hair });
  }
  return out;
}

/** 本機快取路徑（budget/ 不進版控） */
export function faceCachePath(id: string): string {
  return path.join(getProjectRoot(), 'budget', '_images', 'face-lib', `${id}.jpg`);
}

/**
 * 取得某張臉的本機檔案，沒有就下載原尺寸 PNG、縮成長邊 1024 的 JPEG 存起來。
 * 寫檔走「暫存檔 → rename」，同時兩個進程下載同一張也不會讀到半個檔。
 */
export async function ensureFaceImage(id: string, fetchImpl: typeof fetch = fetch): Promise<string> {
  if (!/^[0-9a-f]{6,}$/i.test(id)) throw new Error(`不是圖庫 id：${id}`);
  const dest = faceCachePath(id);
  try {
    await fs.access(dest);
    return dest;
  } catch { /* 沒快取，往下載 */ }

  const url = `${FACE_LIBRARY_BASE}/img/full/${id}.png`;
  const res = await fetchImpl(url, { headers: { 'User-Agent': FACE_LIBRARY_UA } });
  if (!res.ok) throw new Error(`圖庫臉 ${id} 下載失敗：HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  const jpg = await sharp(buf).resize({ width: 1024, height: 1024, fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 90 }).toBuffer();
  await fs.mkdir(path.dirname(dest), { recursive: true });
  const tmp = `${dest}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(tmp, jpg);
  await fs.rename(tmp, dest);
  return dest;
}
