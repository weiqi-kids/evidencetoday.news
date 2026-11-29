/**
 * cover-fit.ts —— 把生成圖處理成合格封面（照 agent.writer 的 fitToCover 規格）。
 *
 * - 門檻（writer 的 cover-grade.ts）：寬 ≥1200、橫式、長寬比 ≥1.3。
 * - 能裁成合格封面 → sharp attention 取景裁成 3:2，只裁不放大。
 * - 直式／裁不動 → 整張置中＋模糊鋪底湊 16:9。
 */
import sharp from 'sharp';

export const COVER_MIN_WIDTH = 1200;
export const COVER_MIN_RATIO = 1.3;

export function isCoverGrade(width: number, height: number): boolean {
  return width >= COVER_MIN_WIDTH && width > height && width / height >= COVER_MIN_RATIO;
}

export async function fitToCover(input: Buffer): Promise<{ buffer: Buffer; width: number; height: number; mode: 'as-is' | 'crop' | 'pad' }> {
  const meta = await sharp(input).rotate().metadata();
  const w = meta.width ?? 0;
  const h = meta.height ?? 0;
  if (!w || !h) throw new Error('fitToCover：讀不到圖片尺寸');

  // 已是 3:2 附近且夠寬：原樣
  if (isCoverGrade(w, h) && Math.abs(w / h - 1.5) < 0.02) return { buffer: input, width: w, height: h, mode: 'as-is' };

  // 橫式且裁成 3:2 後仍 ≥1200 寬：attention 取景裁切
  if (w > h) {
    let cw = w, ch = Math.round(w / 1.5);
    if (ch > h) { ch = h; cw = Math.round(h * 1.5); }
    if (cw >= COVER_MIN_WIDTH) {
      const buffer = await sharp(input).rotate().resize(cw, ch, { fit: 'cover', position: sharp.strategy.attention }).png().toBuffer();
      return { buffer, width: cw, height: ch, mode: 'crop' };
    }
  }

  // 直式或太小：整張置中＋模糊鋪底湊 16:9（只裁不放大，畫布高度沿用原圖高）
  const ch = h;
  const cw = Math.max(Math.round(ch * 16 / 9), w);
  const bg = await sharp(input).rotate().resize(cw, ch, { fit: 'cover' }).blur(40).modulate({ brightness: 0.9 }).toBuffer();
  const buffer = await sharp(bg)
    .composite([{ input: await sharp(input).rotate().toBuffer(), gravity: 'center' }])
    .png().toBuffer();
  return { buffer, width: cw, height: ch, mode: 'pad' };
}
