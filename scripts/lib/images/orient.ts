/**
 * orient.ts —— 人眼看到的寬高（EXIF orientation 5–8 代表旋轉 90°，寬高對調）。
 * optimize.ts 的 addImageDimensions 用。
 */
import type { Metadata } from 'sharp';

export function uprightSize(meta: Pick<Metadata, 'width' | 'height' | 'orientation'>): { width: number; height: number } {
  const w = meta.width ?? 0;
  const h = meta.height ?? 0;
  return (meta.orientation ?? 1) >= 5 ? { width: h, height: w } : { width: w, height: h };
}
