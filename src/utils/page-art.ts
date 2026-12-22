// 頁首插畫：檔案放進 public/images/ai/ui/<key>.webp 就會自動出現，沒有檔案時版面照常、不留空框。
// key 命名：清單頁 `list-<collection>`、專題 `topic-<slug>`、關於頁 `about`、關於頁四步驟 `about-step-1..4`。
// 這些圖是裝飾用途（旁邊一定有同義文字），alt 一律空字串。
import { existsSync } from 'node:fs';
import { join } from 'node:path';

export function pageArt(key: string): string | undefined {
  const src = `/images/ai/ui/${key}.webp`;
  return existsSync(join(process.cwd(), 'public', src)) ? src : undefined;
}
