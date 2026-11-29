/**
 * 圖片體積與版面優化：
 *  - optimizeImageInPlace：就地壓縮生成/落地的圖（resize ≤ MAX_WIDTH、PNG 調色盤化、JPEG 重編碼），
 *    只在結果更小時覆寫。生成型圖（chart/diagram/infographic）為平面色塊，調色盤 PNG 幾乎無損。
 *  - addImageDimensions：export 時讀本地圖檔實際尺寸，補 <img> 的 width/height 屬性（防 CLS）。
 *  - versionHtmlImages：export 時在本地圖網址加內容雜湊，換圖後瀏覽器與 CDN 不會沿用舊圖。
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { uprightSize } from './orient.js';

/** 版面 800px、支援 retina ×2 已足夠 */
const MAX_WIDTH = 1600;

/**
 * 就地壓縮一張圖。SVG 跳過；失敗不丟錯（保留原檔）。
 * @returns 壓縮後省下的 bytes（未壓縮/失敗回 0）
 */
export async function optimizeImageInPlace(file: string): Promise<number> {
  const ext = path.extname(file).toLowerCase();
  if (ext === '.svg') return 0;
  try {
    const before = (await fs.stat(file)).size;
    // 先轉正再縮：重新編碼會丟掉方向標記（見 orient.ts）
    const img = sharp(file).rotate().resize({ width: MAX_WIDTH, withoutEnlargement: true });
    let buf: Buffer;
    if (ext === '.png') {
      buf = await img.png({ palette: true, quality: 90, compressionLevel: 9 }).toBuffer();
    } else if (ext === '.jpg' || ext === '.jpeg') {
      buf = await img.jpeg({ quality: 85 }).toBuffer();
    } else {
      return 0;
    }
    if (buf.length >= before) return 0; // 沒變小就不動（避免反覆重編碼劣化）
    await fs.writeFile(file, buf);
    return before - buf.length;
  } catch {
    return 0; // 壓縮失敗保留原檔，不阻斷
  }
}

/**
 * 為 HTML 中引用本地 images/ 的 <img> 補 width/height 屬性（已有者不動）。
 * 只處理相對路徑 src="images/..."（須在 absolutizeHtmlImages 之前呼叫）。
 */
export async function addImageDimensions(html: string, imagesDir: string): Promise<string> {
  const re = /<img\s([^>]*?)src="images\/([^"]+)"([^>]*?)>/g;
  const matches = [...html.matchAll(re)];
  if (matches.length === 0) return html;

  // 每個檔案只讀一次 metadata
  const dims = new Map<string, { width: number; height: number } | null>();
  for (const m of matches) {
    const file = m[2];
    if (dims.has(file)) continue;
    try {
      const meta = await sharp(path.join(imagesDir, file)).metadata();
      const d = uprightSize(meta); // 寬高要是人眼看到的方向，不是像素存的方向
      dims.set(file, d.width && d.height ? d : null);
    } catch {
      dims.set(file, null); // 檔案不存在/讀取失敗 → 不補
    }
  }

  return html.replace(re, (full, pre: string, file: string, post: string) => {
    if (/\s(?:width|height)=/.test(pre) || /\s(?:width|height)=/.test(post)) return full;
    const d = dims.get(file);
    if (!d) return full;
    return `<img ${pre}src="images/${file}" width="${d.width}" height="${d.height}"${post}>`;
  });
}

/**
 * 本地圖網址加版本參數：`src="images/1.jpg"` → `src="images/1.jpg?v=<內容雜湊前 8 碼>"`。
 *
 * 重生圖時檔名不變（images/1.jpg），而 Cloudflare 對靜態檔給瀏覽器 4 小時快取，
 * 2026-10-23 #1538 站主看到的是 10/22 的舊圖配上新圖說，以為圖根本沒重做。
 * 檔案內容變了網址就跟著變；內容沒變網址也不變，快取照常有效。
 * 須在 addImageDimensions 之後（它比對的是不帶參數的 `images/檔名"`）、絕對化之前呼叫。
 */
export async function versionHtmlImages(html: string, imagesDir: string): Promise<string> {
  const re = /(src=")images\/([^"?#]+)"/g;
  const files = new Set([...html.matchAll(re)].map(m => m[2]));
  const ver = new Map<string, string>();
  for (const file of files) {
    try {
      const buf = await fs.readFile(path.join(imagesDir, decodeURIComponent(file)));
      ver.set(file, createHash('sha256').update(buf).digest('hex').slice(0, 8));
    } catch { /* 檔案不存在：不加參數，交給驗收的「引用的本地圖檔存在」去抓 */ }
  }
  return html.replace(re, (full, pre: string, file: string) =>
    ver.has(file) ? `${pre}images/${file}?v=${ver.get(file)}"` : full);
}
